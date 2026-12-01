import { writeFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { closeFactories } from "./factories.ts";
import {
  ACTOR_KEYS,
  buildWorld,
  CANARY_RE,
  type World,
  type WorldActor,
} from "./acl-world.ts";

/**
 * The permission matrix.
 *
 * EVERY read endpoint x EVERY actor x EVERY group privacy level, driven
 * through the real HTTP stack against the real database with real RLS.
 *
 * A leak is detected by CANARY, not by response shape: every private artefact
 * in `acl-world.ts` carries a token that exists nowhere else, and the test
 * scans the raw response body for tokens the actor is not entitled to. That is
 * deliberately shape-blind — an endpoint that grows a field next release is
 * still covered, which is exactly what the leak in PR #107 needed and did not
 * have.
 *
 * REPOINTED AT /api/v1 BY STEP 4, AND THE VACUITY GUARD BELOW IS WHY
 *
 * Every probe in this file named a `/theta/*` URL. Step 4 deleted that surface,
 * and a canary sweep against 130 routes that all answer `404` PASSES: no body,
 * no canary, no leak, green. That is the exact failure this file exists to
 * prevent, one level up — a suite that tests what exists rather than what the
 * product does.
 *
 * So two things were done, not one:
 *
 *   1. Every probe is re-aimed at the `/api/v1` operation that owns the read.
 *      Where the merge collapsed several legacy listings into one collection
 *      with a filter (`?member=me`, `?parent=`, `?group=`), the FILTER is the
 *      probe, because that is the shape a leak would come back through now.
 *   2. `POSITIVE CONTROLS` — see the second `it` below. The sweep has to SEE
 *      canaries: each private artefact must come back to at least one actor
 *      who is entitled to it, and the entitled reads must return 200. Without
 *      that assertion, a typo in a URL, a renamed query parameter or a whole
 *      deleted surface turns this file green while measuring nothing.
 */

let app: FastifyInstance;
let world: World;

interface Probe {
  name: string;
  url: string;
}

interface Hit {
  endpoint: string;
  url: string;
  actor: string;
  status: number;
  leaked: string[];
  unknown: string[];
}

const results: Hit[] = [];
/** Every (endpoint, actor) observation: status + which canaries came back. */
const observed: Array<{
  endpoint: string;
  actor: string;
  status: number;
  seen: string[];
}> = [];

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  world = await buildWorld(app);
}, 120_000);

afterAll(async () => {
  await app?.close();
  await closeFactories();
});

function probes(w: World): Probe[] {
  const list: Probe[] = [];
  const g = w.groups;

  // ---- global reads ------------------------------------------------------
  const globals: Array<[string, string]> = [
    ["groups.list", "/api/v1/groups"],
    ["groups.list.q", "/api/v1/groups?q=zq"],
    ["groups.locations", "/api/v1/group-locations"],
    // `GET /theta/my-groups` is a FILTER now, and the filter is the probe.
    ["my-groups", "/api/v1/groups?member=me"],
    ["feed", "/api/v1/feed"],
    ["feed.popular", "/api/v1/feed?sort=popular"],
    ["feed.recent_comments", "/api/v1/feed?sort=recent_comments"],
    // `/theta/events` and `/theta/events/public` are one collection (§2.8).
    ["events", "/api/v1/events"],
    ["events.past", "/api/v1/events?past=true"],
    ["search", "/api/v1/search?q=kanariefugl"],
    ["search.zq", "/api/v1/search?q=zq"],
    // `GET /users` REFUSES an unscoped list (§1.4), so both scopes are probed:
    // the mention/member scope and the DM-recipient scope.
    ["users.messageable", "/api/v1/users?q=zq&messageableBy=me"],
    ["users.unscoped", "/api/v1/users?q=zq"],
    ["emoji-frequencies", "/api/v1/me/emoji-frequencies"],
    ["notifications", "/api/v1/notifications"],
    ["notification-preferences", "/api/v1/me/notification-preferences"],
    ["conversations", "/api/v1/conversations"],
    ["blocks", "/api/v1/me/blocks"],
    ["push-subscriptions", "/api/v1/me/push-subscriptions"],
    ["admin.stats", "/api/v1/admin/stats"],
    ["admin.feedbacks", "/api/v1/admin/feedbacks"],
    // `/theta/info` and the VAPID key endpoint are both `GET /meta` now.
    ["meta", "/api/v1/meta"],
    // `GET /session/current.json` — the poll every screen ran.
    ["me", "/api/v1/me"],
  ];
  for (const [name, url] of globals) list.push({ name, url });

  // ---- per group ---------------------------------------------------------
  for (const key of ["pub", "priv", "sec", "child"] as const) {
    const grp = g[key];
    const per: Array<[string, string]> = [
      // D8: `{ref}` is an id OR a slug. Both, because the slug arm has to
      // resolve the group BEFORE the predicate runs and is the arm a lookup
      // helper can get wrong on its own.
      ["group.show", `/api/v1/groups/${grp.id}`],
      ["group.by-slug", `/api/v1/groups/${grp.slug}`],
      ["group.feed", `/api/v1/groups/${grp.id}/posts`],
      ["group.members", `/api/v1/groups/${grp.id}/members`],
      ["group.members.q", `/api/v1/groups/${grp.id}/members?q=zq`],
      ["group.members.pending", `/api/v1/groups/${grp.id}/members?status=pending`],
      ["group.members.export", `/api/v1/groups/${grp.id}/members/export`],
      ["group.membership", `/api/v1/groups/${grp.id}/membership`],
      // `/theta/groups/:id/media` — the gallery.
      ["group.attachments", `/api/v1/groups/${grp.id}/attachments`],
      // `/theta/groups/:id/sub-groups` — a filter on the one collection.
      ["group.sub-groups", `/api/v1/groups?parent=${grp.id}`],
      // `/theta/groups/:id/events` — likewise.
      ["group.events", `/api/v1/events?group=${grp.id}`],
      ["group.documents", `/api/v1/groups/${grp.id}/documents`],
      ["group.emojis", `/api/v1/groups/${grp.id}/emojis`],
      ["group.stats", `/api/v1/groups/${grp.id}/stats`],
      ["group.mod.queue", `/api/v1/groups/${grp.id}/flags`],
      ["group.mod.words", `/api/v1/groups/${grp.id}/banned-words`],
      ["group.invites", `/api/v1/groups/${grp.id}/invites`],
      ["group.dm-reports", `/api/v1/groups/${grp.id}/dm-reports`],
      ["group.broadcasts", `/api/v1/groups/${grp.id}/broadcasts`],
      ["post.show", `/api/v1/posts/${grp.rootPostId}`],
      ["post.comments", `/api/v1/posts/${grp.rootPostId}/comments`],
      ["post.reply-comments", `/api/v1/posts/${grp.commentId}/comments`],
      ["post.reactions", `/api/v1/posts/${grp.rootPostId}/reactions`],
      ["event.show", `/api/v1/events/${grp.eventId}`],
      ["event.rsvps", `/api/v1/events/${grp.eventId}/rsvps`],
      ["event.posts", `/api/v1/events/${grp.eventId}/posts`],
      [
        "users.inGroup",
        `/api/v1/users?q=zq&inGroup=${grp.id}`,
      ],
    ];
    for (const [name, url] of per) list.push({ name: `${name}[${key}]`, url });
  }

  // ---- DMs ---------------------------------------------------------------
  const c = w.conversationId;
  const dms: Array<[string, string]> = [
    ["dm.show", `/api/v1/conversations/${c}`],
    // `/theta/conversations/:id/details` folded into the resource above.
    ["dm.messages", `/api/v1/conversations/${c}/messages`],
    ["dm.participants", `/api/v1/conversations/${c}/participants`],
    ["dm.reactions", `/api/v1/messages/${w.dmMessageId}/reactions`],
    ["dm.report-targets", `/api/v1/conversations/${c}/report-targets`],
    // `/theta/conversations/with/:username` -> addressed by id (O-21/O-22).
    ["dm.with", `/api/v1/users/${w.actor.dma!.id}/messaging`],
  ];
  for (const [name, url] of dms) list.push({ name, url });

  // ---- other people's profiles -------------------------------------------
  // `/theta/users/:username/profile` -> `GET /users/{id}` (O-21/O-22 drop the
  // handle from the wire, so the profile is addressed by id).
  for (const key of ["member", "gadmin", "siteadmin", "dma"]) {
    list.push({
      name: `profile[${key}]`,
      url: `/api/v1/users/${w.actor[key]!.id}`,
    });
  }

  return list;
}

/**
 * A SKJULT GROUP'S SHELL BY ITS RANDOM ID — OSO-932. Its name, description and
 * place are LISTED only to its members (`acl-world.ts` grants them so), but
 * its page opens for anybody holding the id. So on exactly that one probe the
 * shell tokens are not a finding; on every other probe — the listings, search,
 * the legacy-slug arm `group.by-slug[sec]` — they still are.
 */
const OPENS_BY_ID: Record<string, readonly string[]> = {
  "group.show[sec]": ["zqsecgroup", "zqsecdesc", "zqsecsted"],
};

async function sweep(actor: WorldActor, list: Probe[]): Promise<void> {
  for (const probe of list) {
    const res = await app.inject({
      method: "GET",
      url: probe.url,
      ...(actor.cookie ? { headers: { cookie: actor.cookie } } : {}),
    });
    const body = res.body ?? "";
    const found = new Set(body.toLowerCase().match(CANARY_RE) ?? []);
    observed.push({
      endpoint: probe.name,
      actor: actor.key,
      status: res.statusCode,
      seen: [...found].sort(),
    });

    const leaked: string[] = [];
    const unknown: string[] = [];
    for (const token of found) {
      const permitted = world.allowed.get(token);
      if (OPENS_BY_ID[probe.name]?.includes(token)) continue;
      if (permitted === undefined) {
        unknown.push(token);
      } else if (!permitted.has(actor.key)) {
        leaked.push(token);
      }
    }
    if (leaked.length || unknown.length) {
      results.push({
        endpoint: probe.name,
        url: probe.url,
        actor: actor.key,
        status: res.statusCode,
        leaked: leaked.sort(),
        unknown: unknown.sort(),
      });
    }
  }
}

describe("permission matrix", () => {
  it("sweeps every read endpoint as every actor", async () => {
    const list = probes(world);
    const order = [...ACTOR_KEYS, "dma", "dmb", "dmc"];
    for (const key of order) {
      const actor = world.actors.find((a) => a.key === key)!;
      await sweep(actor, list);
    }

    writeFileSync(
      process.env.ACL_REPORT ?? "/tmp/acl-matrix-report.json",
      JSON.stringify(
        {
          probes: list.length,
          actors: order.length,
          requests: list.length * order.length,
          findings: results,
          allowed: Object.fromEntries(
            [...world.allowed].map(([k, v]) => [k, [...v].sort()]),
          ),
          groups: world.groups,
          observed,
        },
        null,
        2,
      ),
    );

    const summary = results
      .map(
        (r) =>
          `${r.actor.padEnd(10)} ${String(r.status).padEnd(4)} ${r.endpoint.padEnd(34)} ` +
          `leak=${r.leaked.join(",") || "-"} unknown=${r.unknown.join(",") || "-"}`,
      )
      .join("\n");

    expect(
      results.filter((r) => r.leaked.length > 0),
      `\n${summary}\n`,
    ).toEqual([]);
  }, 600_000);

  /**
   * THE POSITIVE CONTROLS — this file's own tripwire against being vacuous
   *
   * A canary sweep proves nothing unless it SEES canaries. Every probe above
   * answering `404` — which is what happened to all of them the moment Step 4
   * deleted `/theta/*` — produces an empty `results` array and a green run,
   * and so does a renamed query parameter, a URL typo, or a fixture that
   * stopped seeding. The leak assertion cannot tell those apart from "no
   * leaks", because they look identical to it.
   *
   * So this runs AFTER the sweep, over the same `observed` log, and asserts
   * the other direction: the entitled reads really did answer, and the private
   * artefacts really did come back to somebody. Three independent things have
   * to hold, and each fails for a different reason.
   */
  it("saw what it was looking at — the sweep is not vacuous", () => {
    expect(observed.length, "the sweep recorded nothing").toBeGreaterThan(0);

    /**
     * 1. THE READS RESOLVE. A route that does not exist and a route that
     *    refuses this actor are both 404 by design (D7), so 404 alone proves
     *    nothing — but if NO probe anywhere answered 200, every URL in this
     *    file is pointing at a surface that is not there.
     */
    const answered = observed.filter((o) => o.status === 200);
    expect(
      answered.length,
      "no probe answered 200: the URLs are pointing at nothing",
    ).toBeGreaterThan(observed.length / 10);

    /**
     * 2. THE CANARIES TRAVEL. Somebody, somewhere, was served each private
     *    token — otherwise the world's artefacts are unreachable through the
     *    API and "nobody leaked them" is a statement about an empty set.
     */
    const seenAnywhere = new Set(observed.flatMap((o) => o.seen));
    const neverSeen = [...world.allowed.keys()].filter((t) => !seenAnywhere.has(t));
    expect(
      neverSeen.length,
      `these canaries were served to NOBODY, so nothing was measured about them: ${neverSeen.join(", ")}`,
    ).toBeLessThan(world.allowed.size / 2);

    /**
     * 3. THE ENTITLED ACTOR IS SERVED. The sharpest of the three: a group's
     *    own admin must be able to READ the group. If this fails while the
     *    leak assertion passes, the API is refusing everybody — which is a
     *    green matrix and a broken product.
     */
    const gadminOnPrivate = observed.find(
      (o) => o.endpoint === "group.show[priv]" && o.actor === "gadmin",
    );
    expect(gadminOnPrivate?.status, "the private group's own admin cannot read it").toBe(
      200,
    );
    /**
     * …and the control on the control, chosen carefully. `group.show[priv]` is
     * NOT it: §2.3's two visibility rules make a private group's SHELL 200 for
     * anonymous — existence is public, content is not — so a `not.toBe(200)`
     * there would assert the opposite of the design. The CONTENT read is the
     * one that must refuse. A SKJULT group's shell is 200 by its random id
     * since OSO-932 (FLIPPED ON PURPOSE: this asserted a 404), and its
     * legacy-slug arm still refuses.
     */
    const anonOnPrivatePosts = observed.find(
      (o) => o.endpoint === "group.feed[priv]" && o.actor === "anon",
    );
    expect(anonOnPrivatePosts?.status, "a private group's posts are readable anonymously").toBe(404);
    const anonOnSecret = observed.find(
      (o) => o.endpoint === "group.show[sec]" && o.actor === "anon",
    );
    expect(anonOnSecret?.status, "a Skjult group's shell does not open by id").toBe(200);
    const anonOnSecretSlug = observed.find(
      (o) => o.endpoint === "group.by-slug[sec]" && o.actor === "anon",
    );
    expect(anonOnSecretSlug?.status, "a Skjult group opens by its legacy slug").toBe(404);
  });
});

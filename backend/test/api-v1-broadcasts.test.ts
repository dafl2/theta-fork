import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ANONYMOUS, withData, type Viewer } from "../src/data/context.ts";
import { toProblem } from "../src/http/problems.ts";
import { buildServer } from "../src/server.ts";
import {
  resetBroadcastDispatcher,
  runBroadcastFanout,
  setBroadcastDispatcher,
  type BroadcastFanoutPayload,
} from "../src/modules/discovery/broadcast-job.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
  wireGroup,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * BROADCASTS — spec §2.13 #129/#130 and the history row
 *
 * What this file pins beyond "the routes work":
 *
 *  1. THE PLATFORM-STAFF TRAP, which is the bug this domain was most likely to
 *     ship. `canAdminister(access)` is TRUE for a site moderator;
 *     `app_is_group_admin` — which `posts_broadcast_insert` demands of every
 *     fan-out insert — is not. A route gated on the first would answer 202 to
 *     a site moderator and then produce ZERO posts, with no error anywhere and
 *     a progress bar stuck at 0/N. Asserted as a 403 AND by counting the rows.
 *
 *  2. THE REPLAY THAT FANS OUT TWICE. D13 requires an `Idempotency-Key` here,
 *     `once()` records the answer inside the transaction, and the dispatch
 *     happens after the commit — so a dispatch outside the claim replays the
 *     stored 202 AND fans out again. The post inserts survive that; the
 *     mention notifications do not. Asserted by counting dispatches.
 *
 *  3. THE 403/404 SPLIT, per principal, in both directions: the WRITE refuses
 *     with 403 because the caller is looking at the group's page, the READS
 *     refuse with a 404 that is BYTE-IDENTICAL to a group that does not exist.
 *
 *  4. THE MICROSECOND CURSOR. The history fixtures are written three
 *     microseconds apart inside one millisecond, because that is the only
 *     shape that catches a keyset bound minted from a JavaScript `Date`.
 *
 *  5. THE POLL TOKEN SEES `createdCount`, which is the only thing that moves
 *     while a fan-out runs and which no timestamp on the row reflects — and it
 *     sees the RENDERED group and author too, because it is a hash of the
 *     document rather than a hand-kept list of columns.
 *
 *  6. THE POLL STOPS. `meta.pollAfterMs` is present exactly while the fan-out
 *     is running, on the `unchanged` branch as well as on the full one. The
 *     first version derived it from the DOCUMENT, which is `null` on the
 *     unchanged branch by construction, so a client holding a COMPLETED
 *     broadcast's token was told to come back in a second, forever.
 *
 *  7. THE RLS POLICY ON `broadcasts` IS NOT NARROWER THAN THE BADGE. Enabling
 *     row-level security on a table nine reads already join is the way to
 *     empty a rendered field for everybody and notice nothing, so both
 *     directions are asserted: the parent's admin reads the broadcast, and a
 *     sub-group member who administers nothing still gets
 *     `post.broadcast.parent` on the post the fan-out produced.
 *
 *  8. AND THE SPLIT DOWN THE MIDDLE OF THE ROW (drizzle/0021). Point 7 and the
 *     secret-target leak pull in opposite directions only while the answer has
 *     to be row-shaped. It is not: `theta_app` may SELECT `id` and
 *     `parent_group_id` — which IS the badge — and nothing else, and the rest
 *     of the row, `filters` and `target_count` above all, is reachable only
 *     through `broadcast_admin_details`. Both halves are asserted per
 *     principal, and the badge half includes the ANONYMOUS reader, because the
 *     regression this replaced was invisible precisely because no test ever
 *     asked an anonymous reader for it.
 */

let app: FastifyInstance;

let parentAdmin: SeededUser;
let parentMember: SeededUser;
let parentModerator: SeededUser;
let subAdmin: SeededUser;
let subMember: SeededUser;
let siteAdmin: SeededUser;
let siteModerator: SeededUser;
let stranger: SeededUser;

let parent: SeededGroup;
let subA: SeededGroup;
let subB: SeededGroup;
let lonely: SeededGroup;

const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };
const MISSING_REF = "987654321";

const strip = (body: string) => body.replace(/"requestId":"[^"]*"/, '"requestId":"*"');

/** Every fan-out the routes asked for, in order. */
let dispatched: BroadcastFanoutPayload[] = [];

const get = (url: string, user?: SeededUser) =>
  app.inject({
    method: "GET",
    url,
    ...(user ? { headers: { cookie: cookies[user.id]! } } : {}),
  });

const send = (
  method: "POST" | "PATCH",
  url: string,
  user: SeededUser | null,
  payload?: Record<string, unknown>,
  options: { idempotencyKey?: string | null } = {},
) =>
  app.inject({
    method,
    url,
    headers: {
      ...CLIENT,
      ...(user ? { cookie: cookies[user.id]! } : {}),
      ...(options.idempotencyKey === null
        ? {}
        : { "idempotency-key": options.idempotencyKey ?? randomUUID() }),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

/** A broadcast row with an EXACT `created_at`, for the keyset test. */
async function seedBroadcast(input: {
  parentGroupId: number;
  authorId: number;
  bodyRaw: string;
  createdAt: string;
  targetCount?: number;
}): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO broadcasts (parent_group_id, author_id, body_raw, status,
                            target_count, created_at)
    VALUES (${input.parentGroupId}, ${input.authorId}, ${input.bodyRaw},
            'completed', ${input.targetCount ?? 0},
            ${admin.unsafe(`timestamptz '${input.createdAt}'`)})
    RETURNING id`;
  return Number(rows[0]!.id);
}

async function countBroadcastPosts(broadcastId: number): Promise<number> {
  const rows = await admin<{ n: string }[]>`
    SELECT count(*)::text AS n FROM posts WHERE broadcast_id = ${broadcastId}`;
  return Number(rows[0]!.n);
}

async function countBroadcasts(parentGroupId: number): Promise<number> {
  const rows = await admin<{ n: string }[]>`
    SELECT count(*)::text AS n FROM broadcasts WHERE parent_group_id = ${parentGroupId}`;
  return Number(rows[0]!.n);
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  /**
   * The documented test seam. The default dispatcher is `setImmediate`, which
   * would make every assertion about the fan-out a race; this runs it inline
   * and RECORDS the call, which is what the double-dispatch test counts.
   */
  setBroadcastDispatcher(async (payload) => {
    dispatched.push(payload);
    await runBroadcastFanout(payload);
  });

  parentAdmin = await createUser({ name: "Overgruppeadmin" });
  parentMember = await createUser({ name: "Medlem" });
  parentModerator = await createUser({ name: "Gruppemoderator" });
  subAdmin = await createUser({ name: "Undergruppeadmin" });
  subMember = await createUser({ name: "Undergruppemedlem" });
  siteAdmin = await createUser({ name: "Siteadmin", admin: true });
  siteModerator = await createUser({ name: "Sitemoderator" });
  stranger = await createUser({ name: "Fremmed" });

  await admin`UPDATE users SET moderator = true WHERE id = ${siteModerator.id}`;

  parent = await createGroup({ privacyLevel: "public_group", slug: uniq("over") });
  subA = await createGroup({
    privacyLevel: "public_group",
    slug: uniq("under-a"),
    parentId: parent.id,
  });
  subB = await createGroup({
    privacyLevel: "public_group",
    slug: uniq("under-b"),
    parentId: parent.id,
  });
  lonely = await createGroup({ privacyLevel: "public_group", slug: uniq("alene") });

  await createMembership(parentAdmin.id, parent.id, { role: "admin" });
  await createMembership(parentMember.id, parent.id, { role: "member" });
  await createMembership(parentModerator.id, parent.id, { role: "moderator" });
  await createMembership(subAdmin.id, subA.id, { role: "admin" });
  await createMembership(subMember.id, subA.id, { role: "member" });
  await createMembership(parentAdmin.id, lonely.id, { role: "admin" });

  for (const user of [
    parentAdmin,
    parentMember,
    parentModerator,
    subAdmin,
    subMember,
    siteAdmin,
    siteModerator,
    stranger,
  ]) {
    cookies[user.id] = await signIn(user.id);
  }
});

afterAll(async () => {
  resetBroadcastDispatcher();
  await app.close();
  await closeFactories();
});

// #129 — POST /groups/{ref}/broadcasts

describe("POST /api/v1/groups/{ref}/broadcasts", () => {
  it("accepts a mass post with 202, a Location, and fans it out", async () => {
    dispatched = [];
    const res = await send("POST", `/api/v1/groups/${parent.slug}/broadcasts`, parentAdmin, {
      title: "Vigtigt",
      bodyMarkdown: "Husk generalforsamlingen",
      targetGroupIds: [subA.id, subB.id],
    });

    expect(res.statusCode).toBe(202);
    const { data } = res.json();

    expect(res.headers.location).toBe(
      `/api/v1/groups/${parent.id}/broadcasts/${data.id}`,
    );
    expect(data.title).toBe("Vigtigt");
    expect(data.bodyMarkdown).toBe("Husk generalforsamlingen");
    expect(data.targetCount).toBe(2);
    expect(data.group).toEqual(wireGroup(parent));
    // O-21: the person stanza is {id, name, avatar} and carries no username.
    expect(data.sentBy.id).toBe(parentAdmin.id);
    expect(data.sentBy).not.toHaveProperty("username");

    // The row is serialized INSIDE the transaction, before the dispatch, so
    // the answer is honestly `pending` even though the seam ran inline.
    expect(data.status).toBe("pending");
    expect(dispatched).toHaveLength(1);

    // The fan-out actually produced posts — which is what a 202 promises.
    expect(await countBroadcastPosts(data.id)).toBe(2);

    const after = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${data.id}`,
      parentAdmin,
    );
    expect(after.json().data.status).toBe("completed");
    expect(after.json().data.createdCount).toBe(2);
  });

  it("replays an Idempotency-Key WITHOUT fanning out a second time", async () => {
    dispatched = [];
    const key = randomUUID();
    const payload = {
      title: null,
      bodyMarkdown: "Kun én gang",
      targetGroupIds: [subA.id],
    };

    const first = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      payload,
      { idempotencyKey: key },
    );
    expect(first.statusCode).toBe(202);

    const replay = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      payload,
      { idempotencyKey: key },
    );
    expect(replay.statusCode).toBe(202);
    expect(replay.json().data.id).toBe(first.json().data.id);
    expect(replay.json().meta.idempotentReplay).toBe(true);

    /**
     * THE REGRESSION. `once()` records the answer inside the transaction and
     * the dispatch is outside it, so a dispatch that is not guarded on
     * `!replay` runs twice: the post inserts survive (ON CONFLICT DO NOTHING)
     * but `runBroadcastMentionFanout` is explicitly not idempotent and
     * re-notifies everybody it already reached.
     */
    expect(dispatched).toHaveLength(1);
    expect(await countBroadcastPosts(first.json().data.id)).toBe(1);
  });

  it("refuses the same key with a different body (409)", async () => {
    const key = randomUUID();
    await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      { title: null, bodyMarkdown: "Første", targetGroupIds: [subA.id] },
      { idempotencyKey: key },
    );
    const second = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      { title: null, bodyMarkdown: "Anden", targetGroupIds: [subA.id] },
      { idempotencyKey: key },
    );
    expect(second.statusCode).toBe(409);
    expect(second.json().error.code).toBe("idempotencyKeyReused");
  });

  it("requires the Idempotency-Key header", async () => {
    const res = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      { title: null, bodyMarkdown: "Uden nøgle", targetGroupIds: [subA.id] },
      { idempotencyKey: null },
    );
    expect(res.statusCode).toBe(400);
    expect(res.json().error.message).toContain("Idempotency-Key");
  });

  /**
   * THE HEADLINE. A site moderator is `viewer.isStaff`, so `canAdminister`
   * would admit them — and `app_is_group_admin`, which
   * `posts_broadcast_insert` demands of every insert the fan-out makes, would
   * not. The 403 and the row count are asserted together on purpose: the bug
   * this replaces was a 202 with zero posts behind it.
   */
  it("refuses a SITE MODERATOR with 403 and creates nothing", async () => {
    const before = await countBroadcasts(parent.id);
    dispatched = [];

    const res = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      siteModerator,
      { title: null, bodyMarkdown: "Fra en sitemoderator", targetGroupIds: [subA.id] },
    );

    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("forbidden");
    expect(dispatched).toHaveLength(0);
    expect(await countBroadcasts(parent.id)).toBe(before);
  });

  it("refuses a SITE ADMIN who is not a group admin, for the same reason", async () => {
    const before = await countBroadcasts(parent.id);
    const res = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      siteAdmin,
      { title: null, bodyMarkdown: "Fra en siteadmin", targetGroupIds: [subA.id] },
    );
    // `posts_broadcast_insert` has no `app_is_platform_admin()` arm either, so
    // admitting them here would produce the same silent zero-row fan-out one
    // principal further up (ruling 3 — no ambient superuser).
    expect(res.statusCode).toBe(403);
    expect(await countBroadcasts(parent.id)).toBe(before);
  });

  it("refuses a plain member and a group moderator with 403, not 404", async () => {
    for (const user of [parentMember, parentModerator]) {
      const res = await send(
        "POST",
        `/api/v1/groups/${parent.slug}/broadcasts`,
        user,
        { title: null, bodyMarkdown: "Nej", targetGroupIds: [subA.id] },
      );
      // §1.5: the caller is looking at this group's page right now, so a 404
      // would invent a secret out of a group in front of them.
      expect(res.statusCode).toBe(403);
    }
  });

  it("refuses an anonymous caller with 401", async () => {
    const res = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      null,
      { title: null, bodyMarkdown: "Anonym", targetGroupIds: [subA.id] },
    );
    expect(res.statusCode).toBe(401);
  });

  it("refuses a SUB-group's own admin: only a top-level group may broadcast", async () => {
    const res = await send("POST", `/api/v1/groups/${subA.slug}/broadcasts`, subAdmin, {
      title: null,
      bodyMarkdown: "Fra en undergruppe",
      targetGroupIds: [subB.id],
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.message).toContain("øverst i et træ");
  });

  it("intersects targets against this parent's own sub-groups", async () => {
    dispatched = [];
    const res = await send("POST", `/api/v1/groups/${parent.slug}/broadcasts`, parentAdmin, {
      title: null,
      bodyMarkdown: "Kun til A",
      // `lonely` is a top-level group this admin also administers, and it is
      // NOT a sub-group of `parent`. A broadcast must never reach outside the
      // tree it was sent from, however the client is driven.
      targetGroupIds: [subA.id, lonely.id],
    });
    expect(res.statusCode).toBe(202);
    expect(res.json().data.targetCount).toBe(1);
    expect(dispatched[0]!.groupIds).toEqual([subA.id]);
  });

  it("refuses a target list that intersects to nothing", async () => {
    const res = await send("POST", `/api/v1/groups/${parent.slug}/broadcasts`, parentAdmin, {
      title: null,
      bodyMarkdown: "Ingen modtagere",
      targetGroupIds: [lonely.id],
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.fields[0].path).toBe("targetGroupIds");
  });

  it("refuses an empty body and an empty target list", async () => {
    const empty = await send("POST", `/api/v1/groups/${parent.slug}/broadcasts`, parentAdmin, {
      title: null,
      bodyMarkdown: "   ",
      targetGroupIds: [subA.id],
    });
    expect(empty.statusCode).toBe(422);
    expect(empty.json().error.code).toBe("bodyEmpty");

    const noTargets = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      { title: null, bodyMarkdown: "Til ingen", targetGroupIds: [] },
    );
    expect(noTargets.statusCode).toBe(422);
  });

  it("refuses an unknown body field (strictObject)", async () => {
    const res = await send("POST", `/api/v1/groups/${parent.slug}/broadcasts`, parentAdmin, {
      title: null,
      bodyMarkdown: "Med filter",
      targetGroupIds: [subA.id],
      // The legacy body's `min_members`, deleted rather than ported: it had no
      // caller anywhere in next-app.
      minMembers: 10,
    });
    // A body is `z.strictObject`, and a schema-valid-but-refused body is 422
    // (§1.5); an unknown QUERY parameter is the 400 `unknownParameter` below.
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("validationFailed");
  });
});

// #130 — GET /groups/{ref}/broadcasts/{id}

describe("GET /api/v1/groups/{ref}/broadcasts/{id}", () => {
  it("is pollable, and the token moves when createdCount does", async () => {
    // Seeded pending with no posts, so the fan-out can be simulated by hand.
    const id = await seedBroadcast({
      parentGroupId: parent.id,
      authorId: parentAdmin.id,
      bodyRaw: "Fremdrift",
      createdAt: "2026-03-01 10:00:00.000000+00",
      targetCount: 2,
    });
    await admin`UPDATE broadcasts SET status = 'processing' WHERE id = ${id}`;

    const first = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${id}`,
      parentAdmin,
    );
    expect(first.statusCode).toBe(200);
    const state = first.json().meta.state;
    expect(state).toBeTruthy();
    // A running fan-out gets a cadence hint; a finished one does not.
    expect(first.json().meta.pollAfterMs).toBe(1000);
    expect(first.json().data.createdCount).toBe(0);

    const unchanged = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${id}?ifChanged=${state}`,
      parentAdmin,
    );
    expect(unchanged.statusCode).toBe(200);
    expect(unchanged.json().data).toBeNull();
    expect(unchanged.json().meta.unchanged).toBe(true);
    expect(unchanged.json().meta.state).toBe(state);

    /**
     * §1.10's exact failure mode: `createdCount` is the only thing that moves
     * while a fan-out runs, and NOTHING on the broadcast row reflects it — it
     * is a count of posts in other tables, read through a SECURITY DEFINER
     * function. A token built from the row's own columns would freeze the
     * progress bar at 0.
     */
    await admin`
      INSERT INTO posts (container_type, container_id, group_id, author_id,
                         body_raw, body_html, broadcast_id)
      VALUES ('group', ${subA.id}, ${subA.id}, ${parentAdmin.id},
              'Fremdrift', '<p>Fremdrift</p>', ${id})`;

    const moved = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${id}?ifChanged=${state}`,
      parentAdmin,
    );
    expect(moved.json().data).not.toBeNull();
    expect(moved.json().data.createdCount).toBe(1);
    expect(moved.json().meta.state).not.toBe(state);

    await admin`UPDATE broadcasts SET status = 'completed' WHERE id = ${id}`;
    const done = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${id}`,
      parentAdmin,
    );
    // Terminal: no cadence hint, which is how the server says "stop polling".
    expect(done.json().meta.pollAfterMs).toBeUndefined();
  });

  /**
   * The poll that never stops.
   *
   * `pollAfterMs` present means "ask again"; absent means "stop". The hint used
   * to be derived from the DOCUMENT, and the document is `null` on the
   * `unchanged` branch by construction — so the fallback arm ("we did not
   * build it, assume it is running") fired on EVERY conditional read, and a
   * client that stored the terminal state token and re-sent it on a tab
   * refocus was told to come back in one second, about a broadcast that can
   * never change again, forever. Asserted on the `unchanged` branch in both
   * directions, because the full-document branch was always right.
   */
  it("keeps the cadence hint on the unchanged branch while running, and drops it when terminal", async () => {
    const id = await seedBroadcast({
      parentGroupId: parent.id,
      authorId: parentAdmin.id,
      bodyRaw: "Stop med at polle",
      createdAt: "2026-03-05 10:00:00.000000+00",
      targetCount: 1,
    });
    await admin`UPDATE broadcasts SET status = 'processing' WHERE id = ${id}`;

    const running = await get(`/api/v1/groups/${parent.slug}/broadcasts/${id}`, parentAdmin);
    expect(running.statusCode).toBe(200);
    const runningState = running.json().meta.state as string;
    expect(running.json().meta.pollAfterMs).toBe(1000);

    const stillRunning = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${id}?ifChanged=${runningState}`,
      parentAdmin,
    );
    expect(stillRunning.json().data).toBeNull();
    expect(stillRunning.json().meta.unchanged).toBe(true);
    // A running fan-out: the hint is still there, or the progress bar freezes.
    expect(stillRunning.json().meta.pollAfterMs).toBe(1000);

    await admin`UPDATE broadcasts SET status = 'failed' WHERE id = ${id}`;
    const terminal = await get(`/api/v1/groups/${parent.slug}/broadcasts/${id}`, parentAdmin);
    const terminalState = terminal.json().meta.state as string;
    expect(terminal.json().data.status).toBe("failed");
    expect(terminal.json().meta.pollAfterMs).toBeUndefined();

    // THE REGRESSION: the same terminal broadcast, read conditionally.
    const unchangedTerminal = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${id}?ifChanged=${terminalState}`,
      parentAdmin,
    );
    expect(unchangedTerminal.statusCode).toBe(200);
    expect(unchangedTerminal.json().data).toBeNull();
    expect(unchangedTerminal.json().meta.unchanged).toBe(true);
    expect(unchangedTerminal.json().meta.state).toBe(terminalState);
    expect(unchangedTerminal.json().meta.pollAfterMs).toBeUndefined();
  });

  /**
   * §1.10's rule is that ANYTHING THE DOCUMENT RENDERS must move the token, and
   * the house standard in test/api-v1-feed.test.ts is to mutate each rendered
   * element in turn. `serializeBroadcast` renders the parent group's name and
   * slug and the author's name and avatar; none of them was an input to the
   * hand-enumerated token, and on a COMPLETED broadcast none of the inputs that
   * WERE in it can ever move again — so the token froze and the conditional
   * reader was told "unchanged" about a document that had changed.
   */
  it("moves the token when a rendered element outside the fan-out changes", async () => {
    const author = await createUser({ name: "Oprindeligt navn" });
    cookies[author.id] = await signIn(author.id);
    const stage = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("omdoebt"),
    });
    await createMembership(author.id, stage.id, { role: "admin" });

    const id = await seedBroadcast({
      parentGroupId: stage.id,
      authorId: author.id,
      bodyRaw: "Terminal og uforanderlig",
      createdAt: "2026-03-06 10:00:00.000000+00",
      targetCount: 0,
    });
    // Terminal, so `status`, `createdCount`, `targetCount` and `authorId` are
    // all frozen from here on.
    await admin`UPDATE broadcasts SET status = 'completed' WHERE id = ${id}`;

    const first = await get(`/api/v1/groups/${stage.id}/broadcasts/${id}`, author);
    expect(first.statusCode).toBe(200);
    const state = first.json().meta.state as string;
    expect(first.json().data.group.name).toBe(stage.name);
    expect(first.json().data.sentBy.name).toBe("Oprindeligt navn");

    // 1. THE GROUP'S NAME — rendered as `group`, not an input to the fan-out.
    await admin`UPDATE groups SET name = 'Nyt gruppenavn' WHERE id = ${stage.id}`;
    const afterRename = await get(
      `/api/v1/groups/${stage.id}/broadcasts/${id}?ifChanged=${state}`,
      author,
    );
    expect(afterRename.json().data).not.toBeNull();
    expect(afterRename.json().data.group.name).toBe("Nyt gruppenavn");
    const renamedState = afterRename.json().meta.state as string;
    expect(renamedState).not.toBe(state);

    // 2. THE AUTHOR'S DISPLAY NAME — rendered as `sentBy`.
    await admin`UPDATE users SET first_name = 'Nyt', last_name = 'forfatternavn' WHERE id = ${author.id}`;
    const afterAuthor = await get(
      `/api/v1/groups/${stage.id}/broadcasts/${id}?ifChanged=${renamedState}`,
      author,
    );
    expect(afterAuthor.json().data).not.toBeNull();
    expect(afterAuthor.json().data.sentBy.name).toBe("Nyt forfatternavn");
    expect(afterAuthor.json().meta.state).not.toBe(renamedState);

    // And it settles: nothing moved, so the token holds.
    const settled = await get(
      `/api/v1/groups/${stage.id}/broadcasts/${id}?ifChanged=${afterAuthor.json().meta.state}`,
      author,
    );
    expect(settled.json().data).toBeNull();
    expect(settled.json().meta.unchanged).toBe(true);
  });

  it("answers a non-admin with a 404 byte-identical to a missing group", async () => {
    const id = await seedBroadcast({
      parentGroupId: parent.id,
      authorId: parentAdmin.id,
      bodyRaw: "Hemmeligt nok",
      createdAt: "2026-03-02 10:00:00.000000+00",
    });

    const missingGroup = await get(
      `/api/v1/groups/${MISSING_REF}/broadcasts/${id}`,
      parentMember,
    );
    expect(missingGroup.statusCode).toBe(404);

    for (const user of [parentMember, parentModerator, siteAdmin, siteModerator, stranger]) {
      const res = await get(
        `/api/v1/groups/${parent.slug}/broadcasts/${id}`,
        user,
      );
      expect(res.statusCode).toBe(404);
      // D7: not merely the same status — the same BYTES.
      expect(strip(res.body)).toBe(strip(missingGroup.body));
    }

    const anon = await get(`/api/v1/groups/${parent.slug}/broadcasts/${id}`);
    expect(anon.statusCode).toBe(404);
    expect(strip(anon.body)).toBe(strip(missingGroup.body));
  });

  it("does not distinguish a broadcast that exists from one that does not", async () => {
    // The capability is decided BEFORE the row is looked up, so the two 404s
    // cannot be used to enumerate broadcast ids.
    const real = await seedBroadcast({
      parentGroupId: parent.id,
      authorId: parentAdmin.id,
      bodyRaw: "Findes",
      createdAt: "2026-03-03 10:00:00.000000+00",
    });
    const existing = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${real}`,
      stranger,
    );
    const absent = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/999999999`,
      stranger,
    );
    expect(existing.statusCode).toBe(404);
    expect(strip(existing.body)).toBe(strip(absent.body));
  });

  it("404s a broadcast belonging to another group", async () => {
    const elsewhere = await seedBroadcast({
      parentGroupId: lonely.id,
      authorId: parentAdmin.id,
      bodyRaw: "Andet sted",
      createdAt: "2026-03-04 10:00:00.000000+00",
    });
    const res = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${elsewhere}`,
      parentAdmin,
    );
    expect(res.statusCode).toBe(404);
  });
});

// GET /groups/{ref}/broadcasts — the history

describe("GET /api/v1/groups/{ref}/broadcasts", () => {
  it("pages on (createdAt, id) through a single millisecond", async () => {
    const history = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("historik"),
    });
    await createMembership(parentAdmin.id, history.id, { role: "admin" });

    /**
     * THREE MICROSECONDS INSIDE ONE MILLISECOND. A keyset bound minted from a
     * JavaScript `Date` truncates to `…123Z`, and `created_at < '…123Z'` is
     * FALSE for a row at `…123400` — so that row is returned by no page at
     * all. Written as literals because postgres.js serialises an interpolated
     * value destined for `timestamptz` through a `Date`.
     */
    const ids = [
      await seedBroadcast({
        parentGroupId: history.id,
        authorId: parentAdmin.id,
        bodyRaw: "Ældst",
        createdAt: "2026-04-01 09:00:00.123400+00",
      }),
      await seedBroadcast({
        parentGroupId: history.id,
        authorId: parentAdmin.id,
        bodyRaw: "Midt",
        createdAt: "2026-04-01 09:00:00.123500+00",
      }),
      await seedBroadcast({
        parentGroupId: history.id,
        authorId: parentAdmin.id,
        bodyRaw: "Nyest",
        createdAt: "2026-04-01 09:00:00.123600+00",
      }),
    ];

    const first = await get(
      `/api/v1/groups/${history.slug}/broadcasts?limit=2`,
      parentAdmin,
    );
    expect(first.statusCode).toBe(200);
    expect(first.json().data.map((b: { id: number }) => b.id)).toEqual([
      ids[2],
      ids[1],
    ]);
    expect(first.json().page.hasMore).toBe(true);
    expect(first.json().page.limit).toBe(2);
    // §1.3: no `total`, ever.
    expect(first.json().page).not.toHaveProperty("total");

    const second = await get(
      `/api/v1/groups/${history.slug}/broadcasts?limit=2&cursor=${encodeURIComponent(
        first.json().page.nextCursor,
      )}`,
      parentAdmin,
    );
    expect(second.json().data.map((b: { id: number }) => b.id)).toEqual([ids[0]]);
    expect(second.json().page.hasMore).toBe(false);
    expect(second.json().page.nextCursor).toBeNull();
  });

  it("refuses a cursor minted against a different group", async () => {
    const other = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("andet"),
    });
    await createMembership(parentAdmin.id, other.id, { role: "admin" });
    await seedBroadcast({
      parentGroupId: other.id,
      authorId: parentAdmin.id,
      bodyRaw: "Andet",
      createdAt: "2026-04-02 09:00:00.000000+00",
    });
    await seedBroadcast({
      parentGroupId: other.id,
      authorId: parentAdmin.id,
      bodyRaw: "Andet igen",
      createdAt: "2026-04-02 09:00:01.000000+00",
    });

    const page = await get(
      `/api/v1/groups/${other.slug}/broadcasts?limit=1`,
      parentAdmin,
    );
    const cursor = page.json().page.nextCursor as string;

    const crossed = await get(
      `/api/v1/groups/${parent.slug}/broadcasts?limit=1&cursor=${encodeURIComponent(cursor)}`,
      parentAdmin,
    );
    expect(crossed.statusCode).toBe(400);
    expect(crossed.json().error.code).toBe("cursorMismatch");
  });

  it("gives a group with no sub-groups an EMPTY history, not a refusal", async () => {
    // The legacy `assertBroadcastable` 403'd this — a probe with no purpose.
    const childless = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("barnloes"),
    });
    await createMembership(parentAdmin.id, childless.id, { role: "admin" });

    const res = await get(`/api/v1/groups/${childless.slug}/broadcasts`, parentAdmin);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual([]);
    expect(res.json().page.hasMore).toBe(false);
  });

  it("answers every non-admin principal with the missing-group 404", async () => {
    const missing = await get(`/api/v1/groups/${MISSING_REF}/broadcasts`, parentMember);
    expect(missing.statusCode).toBe(404);

    for (const user of [parentMember, parentModerator, siteAdmin, siteModerator, stranger]) {
      const res = await get(`/api/v1/groups/${parent.slug}/broadcasts`, user);
      expect(res.statusCode).toBe(404);
      expect(strip(res.body)).toBe(strip(missing.body));
    }
    const anon = await get(`/api/v1/groups/${parent.slug}/broadcasts`);
    expect(anon.statusCode).toBe(404);
    expect(strip(anon.body)).toBe(strip(missing.body));
  });

  it("never substitutes an excerpt for a missing title (C3)", async () => {
    const id = await seedBroadcast({
      parentGroupId: lonely.id,
      authorId: parentAdmin.id,
      bodyRaw: "En besked helt uden overskrift",
      createdAt: "2026-04-03 09:00:00.000000+00",
    });
    const res = await get(`/api/v1/groups/${lonely.slug}/broadcasts`, parentAdmin);
    const row = res.json().data.find((b: { id: number }) => b.id === id);
    expect(row.title).toBeNull();
    expect(row.bodyMarkdown).toBe("En besked helt uden overskrift");
  });

  it("refuses an unknown query parameter (§1.4)", async () => {
    const res = await get(
      `/api/v1/groups/${parent.slug}/broadcasts?limitt=5`,
      parentAdmin,
    );
    expect(res.statusCode).toBe(400);
  });
});

// drizzle/0019 — the RLS policy on `broadcasts`, in BOTH directions

describe("the row-level security policy on `broadcasts`", () => {
  /**
   * THE REGRESSION THIS FILE EXISTS FOR, and it is not about this domain's
   * routes at all.
   *
   * `broadcasts` had no policy before drizzle/0019. Adding
   * `USING (app_is_group_admin(parent_group_id))` and nothing else is NARROWER
   * THAN A READ THAT ALREADY SHIPPED: `src/data/content.ts` LEFT JOINs this
   * table on every post read to build the "Fra <overgruppe>" badge, and the
   * reader of a mass post is by construction a member of the SUB-group and an
   * admin of nothing. Under the one-arm policy the joined row is filtered out,
   * `post.broadcast.parent` comes back `null`, and the attribution silently
   * disappears for everyone except the parent's own admins — with no error and
   * no failing test, because no test asserted the badge.
   *
   * Both directions are asserted here because fixing it the lazy way (drop the
   * policy, or widen it to `true`) would pass the first half and hand a member
   * of a targeted sub-group the fan-out's audit through
   * `GET /groups/{ref}/broadcasts`. The second half pins that shut.
   */
  it("keeps the 'Fra <overgruppe>' badge for a sub-group member who administers nothing", async () => {
    dispatched = [];
    const created = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      {
        title: "Badge",
        bodyMarkdown: "Fra overgruppen til undergruppen",
        targetGroupIds: [subA.id],
      },
    );
    expect(created.statusCode).toBe(202);
    const broadcastId = created.json().data.id as number;

    const rows = await admin<{ id: string }[]>`
      SELECT id FROM posts WHERE broadcast_id = ${broadcastId} AND group_id = ${subA.id}`;
    expect(rows).toHaveLength(1);
    const postId = Number(rows[0]!.id);

    /**
     * DIRECTION 1 — the ordinary member's badge renders. `subMember` is an
     * active member of the sub-group and holds no role in the parent, so
     * `app_is_group_admin(parent.id)` is FALSE for them: this read passes only
     * because the policy's second arm admits a broadcast whose produced post
     * the viewer can see.
     */
    for (const reader of [subMember, subAdmin]) {
      const post = await get(`/api/v1/posts/${postId}`, reader);
      expect(post.statusCode).toBe(200);
      expect(post.json().data.broadcast).toEqual({
        id: broadcastId,
        parent: wireGroup(parent),
      });
    }

    /**
     * DIRECTION 2 — the same widening must not open the broadcast itself. A
     * member of a TARGETED sub-group is exactly the principal the second arm
     * admits at the database, and the route still owes them the missing-group
     * 404, byte for byte.
     */
    const missing = await get(`/api/v1/groups/${MISSING_REF}/broadcasts/${broadcastId}`, subMember);
    expect(missing.statusCode).toBe(404);
    for (const url of [
      `/api/v1/groups/${parent.slug}/broadcasts/${broadcastId}`,
      `/api/v1/groups/${parent.id}/broadcasts/${broadcastId}`,
    ]) {
      const res = await get(url, subMember);
      expect(res.statusCode).toBe(404);
      expect(strip(res.body)).toBe(strip(missing.body));
    }
    const history = await get(`/api/v1/groups/${parent.slug}/broadcasts`, subMember);
    expect(history.statusCode).toBe(404);

    // DIRECTION 3 — and the admin the policy was written for still reads it.
    const asAdmin = await get(
      `/api/v1/groups/${parent.slug}/broadcasts/${broadcastId}`,
      parentAdmin,
    );
    expect(asAdmin.statusCode).toBe(200);
    expect(asAdmin.json().data.id).toBe(broadcastId);
    expect(asAdmin.json().data.createdCount).toBe(1);
  });
});

// drizzle/0021 — the COLUMNS are narrow, the row is not

/**
 * Read these as ROWS through the app role rather than through a route. The
 * defect drizzle/0021 closes never reached a route — nothing SELECTs `filters`
 * on the wire — so pinning it at the HTTP boundary would pin nothing.
 * `withData` is the same transaction every request handler runs in
 * (`SET LOCAL app.user_id`, the `theta_app` role, every policy and every GRANT
 * in force), so "what does Postgres hand this viewer" is exactly the question
 * these helpers ask.
 *
 * THE SPLIT drizzle/0021 INSTALLS, in one sentence: `theta_app` holds SELECT on
 * `broadcasts (id, parent_group_id)` and on nothing else, and the rest of the
 * row is reachable only through `broadcast_admin_details`, which is gated on
 * `app_is_group_admin(parent_group_id)`. So there are three questions, not
 * one, and they have three different answers per principal.
 */
const badgeColumnsFor = (viewer: Viewer, broadcastId: number) =>
  withData(viewer, (ctx) =>
    ctx.tx.execute(
      sql`SELECT id, parent_group_id FROM broadcasts WHERE id = ${broadcastId}`,
    ),
  ).then((rows) => [...rows]);

const adminDetailsFor = (viewer: Viewer, broadcastId: number) =>
  withData(viewer, (ctx) =>
    ctx.tx.execute(
      sql`SELECT id, filters::text AS filters, target_count, body_raw
            FROM broadcast_admin_details WHERE id = ${broadcastId}`,
    ),
  ).then((rows) => [...rows]);

/** The refusal a SELECT of a restricted column earns, whoever asks. */
const restrictedColumnsFor = (viewer: Viewer, broadcastId: number) =>
  withData(viewer, (ctx) =>
    ctx.tx.execute(
      sql`SELECT filters, target_count FROM broadcasts WHERE id = ${broadcastId}`,
    ),
  );

const asViewer = (user: SeededUser): Viewer => ({ id: user.id, isStaff: false });

describe("drizzle/0021 — `filters` and `target_count` belong to the parent's admins", () => {
  /**
   * THE FACT UNDER PROTECTION. `filters` is the jsonb naming every targeted
   * sub-group, SECRET ONES INCLUDED, and `target_count` is a cardinality
   * oracle over the same set. The id of a secret group is precisely what D7
   * and quirk Q5 exist to hide, and `groups_select` hides it correctly — so a
   * broadcast row that hands it back is the backstop walking through itself.
   *
   * drizzle/0019 gave that row to EVERY viewer, anonymous included, the moment
   * the fan-out produced a post in a public sub-group. The first version of
   * 0021 narrowed the row's second arm to a membership, which handed it to
   * every member of every targeted sub-group instead — narrower, still wrong,
   * and it emptied the badge (below) on the way past. The disclosure is not
   * row-shaped and no policy can make it so; this is a COLUMN GRANT.
   *
   * The previous version of this test asserted `broadcastRowsFor(subMember)`
   * and `broadcastRowsFor(secretMember)` each returned ONE ROW — it certified
   * the residual leak as acceptance criteria. It is deleted, deliberately, and
   * replaced by its opposite.
   */
  it("refuses the restricted columns to every principal, the parent's admin included", async () => {
    const secretSub = await createGroup({
      privacyLevel: "secret_group",
      slug: uniq("hemmelig"),
      parentId: parent.id,
    });
    const secretMember = await createUser({ name: "Hemmeligt medlem" });
    await createMembership(secretMember.id, secretSub.id, { role: "member" });
    cookies[secretMember.id] = await signIn(secretMember.id);

    dispatched = [];
    const created = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      {
        title: "Til begge",
        bodyMarkdown: "En besked til en åben og en hemmelig undergruppe",
        targetGroupIds: [subA.id, secretSub.id],
      },
    );
    expect(created.statusCode).toBe(202);
    const broadcastId = created.json().data.id as number;

    // The row really does record the SECRET group's id ...
    const stored = await admin<{ filters: { targetGroupIds: number[] } }[]>`
      SELECT filters FROM broadcasts WHERE id = ${broadcastId}`;
    expect(stored[0]!.filters.targetGroupIds).toContain(secretSub.id);
    /**
     * ... and that id is still the thing to protect. FLIPPED ON PURPOSE BY
     * OSO-932: `groups_select` used to hide the secret group's row from the
     * principals below, and asserted so here. A Skjult group's row is
     * readable by anybody who already holds its id (drizzle/0080) — but the id
     * is exactly what a Skjult group keeps out of every listing, so a column
     * that hands it out is still the leak this test exists for.
     */
    const anonymousGroups = await withData(ANONYMOUS, (ctx) =>
      ctx.tx.execute(sql`SELECT id FROM groups WHERE id = ${secretSub.id}`),
    );
    expect([...anonymousGroups]).toHaveLength(1);

    /**
     * DIRECTION 1 — the restricted columns are not readable from the table by
     * ANYONE through `theta_app`. Not zero rows: a REFUSAL, SQLSTATE 42501.
     * That distinction is the point of doing this with a grant instead of a
     * policy — a query that forgets the rule cannot quietly return the column,
     * because it cannot run at all.
     */
    for (const viewer of [
      ANONYMOUS,
      asViewer(stranger),
      asViewer(parentMember),
      asViewer(subMember),
      asViewer(secretMember),
      { id: siteAdmin.id, isStaff: true },
      asViewer(parentAdmin),
    ]) {
      await expect(restrictedColumnsFor(viewer, broadcastId)).rejects.toMatchObject({
        cause: { code: "42501" },
      });
    }

    /**
     * DIRECTION 2 — the ONE door, and who it opens for. Only the parent
     * group's admin, which is `canBroadcast` at the route and
     * `app_is_group_admin` in the view: the answer the route gives and the
     * answer the database gives cannot drift.
     */
    const asParentAdmin = await adminDetailsFor(asViewer(parentAdmin), broadcastId);
    expect(asParentAdmin).toHaveLength(1);
    expect(JSON.parse((asParentAdmin[0] as { filters: string }).filters)).toEqual({
      targetGroupIds: [subA.id, secretSub.id],
    });
    expect(Number((asParentAdmin[0] as { target_count: number }).target_count)).toBe(2);

    for (const viewer of [
      ANONYMOUS,
      asViewer(stranger),
      // A member of the PARENT is not a member of any sub-group, and parent
      // membership does not inherit downwards — only parent ADMIN does.
      asViewer(parentMember),
      asViewer(parentModerator),
      // The two principals the first 0021 handed the whole row to.
      asViewer(subMember),
      asViewer(subAdmin),
      asViewer(secretMember),
      // No ambient superuser: a site admin holding no group role is nobody
      // here, and `posts_broadcast_insert` has no staff arm either.
      { id: siteAdmin.id, isStaff: true },
    ]) {
      expect(await adminDetailsFor(viewer, broadcastId)).toHaveLength(0);
    }

    /**
     * DIRECTION 3 — and the fan-out's audit stays out of the SERIALIZED
     * answer too, for the same principals, byte-identical to a group that does
     * not exist. `targetCount` is on the wire; this is the route half of the
     * same rule.
     */
    const missing = await get(`/api/v1/groups/${MISSING_REF}/broadcasts`, subMember);
    expect(missing.statusCode).toBe(404);
    for (const user of [subMember, subAdmin, parentMember, secretMember, siteAdmin]) {
      const res = await get(`/api/v1/groups/${parent.slug}/broadcasts`, user);
      expect(res.statusCode).toBe(404);
      expect(strip(res.body)).toBe(strip(missing.body));
    }
    const asAdmin = await get(`/api/v1/groups/${parent.slug}/broadcasts`, parentAdmin);
    expect(asAdmin.statusCode).toBe(200);
    expect(
      (asAdmin.json().data as { id: number; targetCount: number }[]).find(
        (b) => b.id === broadcastId,
      )?.targetCount,
    ).toBe(2);
  });
});

describe("drizzle/0021 — the 'Fra <overgruppe>' badge belongs to the reader of the post", () => {
  /**
   * THE DIRECTION A NARROWING BREAKS IN SILENCE, and the reason this test
   * exists at all: `src/data/content.ts` LEFT JOINs `broadcasts` on EVERY post
   * read to build `post.broadcast.parent`, which
   * `next-app/components/PostCard.tsx` renders as "Fra <overgruppe>". There
   * are exactly two such joins — `hydrateFeed()`, which serves the feed, the
   * group slice AND `GET /posts/{id}`, and `hydrateFlaggedContent()`, the
   * moderation queue card — and they feed BOTH serializers, so the loss lands
   * on the legacy `/theta` surface the deployed UI renders as well as on
   * /api/v1. (Named, not numbered: content.ts is not this domain's file.) A
   * filtered LEFT JOIN is a NULL, not an error, so a policy narrower than that
   * join empties a rendered field with nothing in any log.
   *
   * The first version of 0021 did exactly that: it required a MEMBERSHIP in
   * the sub-group the mass post landed in, which an anonymous visitor to a
   * PUBLIC sub-group does not have and never will. Measured then, on the
   * seeded world below: four of six principals lost the badge on a fully
   * public post.
   *
   * So the rule is asserted per principal, through the route, and the
   * anonymous reader is in the list.
   */
  it("renders for EVERY reader of the produced post, anonymous included", async () => {
    dispatched = [];
    const created = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      {
        title: "Badge efter 0021",
        bodyMarkdown: "Attributionen skal stå der for alle der kan læse opslaget",
        targetGroupIds: [subA.id],
      },
    );
    expect(created.statusCode).toBe(202);
    const broadcastId = created.json().data.id as number;

    const rows = await admin<{ id: string }[]>`
      SELECT id FROM posts WHERE broadcast_id = ${broadcastId} AND group_id = ${subA.id}`;
    expect(rows).toHaveLength(1);
    const postId = Number(rows[0]!.id);

    const badge = {
      id: broadcastId,
      parent: wireGroup(parent),
    };

    // `undefined` is the ANONYMOUS request: no cookie at all.
    for (const reader of [
      undefined,
      stranger,
      parentMember,
      subMember,
      subAdmin,
      siteAdmin,
      parentAdmin,
    ]) {
      const post = await get(`/api/v1/posts/${postId}`, reader);
      expect(post.statusCode).toBe(200);
      expect(post.json().data.broadcast).toEqual(badge);

      /**
       * THE SECOND SURFACE IS GONE. This loop also drove
       * `GET /theta/feed/topics/:id`, on the argument that it was "the one the
       * deployed UI renders and the one a v1-only check walks straight past" —
       * true while both surfaces existed, and the reason the assertion was
       * worth making twice.
       *
       * Step 4 deleted it. What made the doubling worth it is UNCHANGED and is
       * why nothing is lost here: both readers took the badge from the SAME
       * `hydrateFeed()` LEFT JOIN in `src/data/content.ts`, so a row policy
       * narrower than that join still empties the field with nothing in any
       * log — and the loop below asserts the two granted columns directly on
       * the row, per principal, which is upstream of BOTH serializers and was
       * always the half that could not be faked by a serializer bug.
       */
    }

    // The row underneath says the same thing, and says ONLY that: the two
    // granted columns, for the same seven principals.
    for (const viewer of [
      ANONYMOUS,
      asViewer(stranger),
      asViewer(parentMember),
      asViewer(subMember),
      asViewer(subAdmin),
      { id: siteAdmin.id, isStaff: true },
      asViewer(parentAdmin),
    ]) {
      const row = await badgeColumnsFor(viewer, broadcastId);
      expect(row).toHaveLength(1);
      expect(Number((row[0] as { parent_group_id: number }).parent_group_id)).toBe(
        parent.id,
      );
    }
  });

  /**
   * THE OTHER HALF, and the one the widened row would get wrong: a reader who
   * cannot see ANY produced post gets nothing at all — not the badge, not the
   * two granted columns, not the row. Here the fan-out lands only in a SECRET
   * sub-group, so everyone outside it is such a reader.
   */
  it("gives NOTHING to a reader who cannot see a post the fan-out produced", async () => {
    const secretOnly = await createGroup({
      privacyLevel: "secret_group",
      slug: uniq("kun-hemmelig"),
      parentId: parent.id,
    });
    const insider = await createUser({ name: "Indviet" });
    await createMembership(insider.id, secretOnly.id, { role: "member" });

    dispatched = [];
    const created = await send(
      "POST",
      `/api/v1/groups/${parent.slug}/broadcasts`,
      parentAdmin,
      {
        title: "Kun hemmelig",
        bodyMarkdown: "Denne fan-out rammer kun en hemmelig undergruppe",
        targetGroupIds: [secretOnly.id],
      },
    );
    expect(created.statusCode).toBe(202);
    const broadcastId = created.json().data.id as number;

    const produced = await admin<{ id: string }[]>`
      SELECT id FROM posts WHERE broadcast_id = ${broadcastId}`;
    expect(produced).toHaveLength(1);

    for (const viewer of [
      ANONYMOUS,
      asViewer(stranger),
      asViewer(parentMember),
      asViewer(subMember),
      { id: siteAdmin.id, isStaff: true },
    ]) {
      expect(await badgeColumnsFor(viewer, broadcastId)).toHaveLength(0);
    }

    // The two who may: the member the fan-out reached, and the parent's admin
    // the row belongs to.
    expect(await badgeColumnsFor(asViewer(insider), broadcastId)).toHaveLength(1);
    expect(await badgeColumnsFor(asViewer(parentAdmin), broadcastId)).toHaveLength(1);
  });
});

// An RLS refusal is a PERMISSION answer, not a server fault

describe("SQLSTATE 42501 reaching the /api/v1 error funnel", () => {
  /**
   * `new row violates row-level security policy` and every
   * `app_assert_*_admin()` RAISE arrive as SQLSTATE 42501. drizzle/0005 says
   * of its own RAISE: "The route maps it to 403; it never reaches the client
   * as a 500." Nothing mapped it, so it did — see the legacy massepost
   * regression this batch fixes. The mapping is generic ON PURPOSE: the
   * Postgres message names the table and the policy, and that text must never
   * reach a client.
   */
  it("answers 403, not 500, and says nothing about the table or the policy", () => {
    const pgError = Object.assign(
      new Error('new row violates row-level security policy for table "broadcasts"'),
      { code: "42501" },
    );
    const problem = toProblem(pgError);
    expect(problem.statusCode).toBe(403);
    expect(problem.code).toBe("forbidden");
    expect(problem.message).not.toContain("broadcasts");
    expect(problem.message).not.toContain("row-level");
  });
});

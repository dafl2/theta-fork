import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { admin, closeFactories } from "./factories.ts";
import { buildWorld, CANARY_RE, type World } from "./acl-world.ts";

/**
 * Adversarial probes.
 *
 * The matrix asks "does the honest request leak?". This file asks the other
 * question: what happens when the request is dishonest — an injection payload
 * in the search box, a group id that belongs to somebody else, a blocked user
 * who wants through anyway, a member who was banned an hour ago.
 *
 * REPOINTED AT /api/v1 BY STEP 4 — AND THAT WAS NOT OPTIONAL
 *
 * Every probe here named a `/theta/*` URL, and almost every assertion is
 * `not.toContain(canary)`. A deleted route answers `404` with an error body
 * that contains no canary, so this ENTIRE FILE would have passed while probing
 * nothing at all — the most dangerous shape a security suite can take. The
 * URLs are the test; they had to move with the surface.
 *
 * Two things changed besides the paths:
 *
 *   1. CREDENTIALS. D6 replaced the CSRF double-submit with a required
 *      `X-Theta-Client` header on `/api/v1`, and D13 requires an
 *      `Idempotency-Key` on several writes. A write refused in an onRequest
 *      hook proves nothing about authorization, so `send()` carries both.
 *   2. THE REFUSAL SHAPE. The NUL-byte guard still throws the same
 *      `badRequest()`, but the v1 handler renders it as a Problem
 *      (`error.code === "badRequest"`) rather than the legacy
 *      `error_code: "bad_request"` body. Same guard, same status, one
 *      envelope.
 */

let app: FastifyInstance;
let world: World;

/** A secret sub-group under a PUBLIC parent — the shape the world lacks. */
let publicParentId: number;
let secretChildId: number;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  world = await buildWorld(app);

  const parent = await admin<{ id: number }[]>`
    INSERT INTO groups (name, legacy_slug, privacy_level)
    VALUES ('zqopenparent', 'zqopenparent', 'public_group') RETURNING id`;
  publicParentId = Number(parent[0]!.id);
  const child = await admin<{ id: number }[]>`
    INSERT INTO groups (name, legacy_slug, description, privacy_level, parent_id)
    VALUES ('zqhiddenchild', 'zqhiddenchild', 'zqhiddenchilddesc',
            'secret_group', ${publicParentId}) RETURNING id`;
  secretChildId = Number(child[0]!.id);
  await admin`
    INSERT INTO posts (container_type, container_id, group_id, author_id, body_raw, body_html)
    VALUES ('group', ${secretChildId}, ${secretChildId}, ${world.actor.member!.id},
            'zqhiddenchildpost', '<p>zqhiddenchildpost</p>')`;
}, 120_000);

afterAll(async () => {
  await app?.close();
  await closeFactories();
});

function get(url: string, cookie: string | null) {
  return app.inject({
    method: "GET",
    url,
    ...(cookie ? { headers: { cookie } } : {}),
  });
}

function send(
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  body: unknown,
  cookie: string | null,
) {
  return app.inject({
    method,
    url,
    headers: {
      ...(cookie ? { cookie } : {}),
      // D6 and D13. Both always, so a refusal is the AUTHORIZATION's and never
      // a missing-header 400 standing in for one.
      "x-theta-client": "theta-test/1.0",
      "idempotency-key": randomUUID(),
      ...(body === undefined ? {} : { "content-type": "application/json" }),
    },
    ...(body === undefined ? {} : { payload: JSON.stringify(body) }),
  });
}


/**
 * Payloads aimed at the two places a string reaches SQL as something other
 * than a bound parameter: `to_tsquery`, which parses an OPERATOR EXPRESSION,
 * and the `ILIKE` patterns, whose wildcards turn a lookup into a table scan.
 */
/**
 * A NUL byte, written as an ESCAPE. It used to sit in the array below as a
 * literal byte — an invisible gap before `zq` that a comment had to warn
 * readers about, and that no editor renders. The byte still reaches the query
 * string either way; `encodeURIComponent` turns it into `%00`.
 */
const NUL_PAYLOAD = "\u0000zq";

const INJECTIONS = [
  "' OR 1=1 --",
  "'; DROP TABLE posts; --",
  "\\'; DELETE FROM groups WHERE 1=1; --",
  "') OR ('a'='a",
  "1' UNION SELECT body_raw FROM posts --",
  "zq%' OR privacy_level='secret_group' --",
  "%",
  "_",
  "\\",
  "%%%%%%%%",
  "a' & 'b",
  "!zq:*",
  "(zq | zq)",
  "zq:*:*:*",
  "'||(SELECT body_raw FROM posts LIMIT 1)||'",
  "$$; SELECT 1; --",
  NUL_PAYLOAD,
  "å' OR 1=1 --",
];

describe("SQL injection", () => {
  /**
   * THE FREE-TEXT SURFACES: every parameter whose value is a STRING the caller
   * chooses and the server puts into a query — `to_tsquery`, an `ILIKE`
   * pattern, or the slug arm of `{ref}`. A payload here is a legitimate value
   * as far as the contract is concerned, which is what makes them the surfaces
   * the NUL-byte control below can use: `zq` must be SERVED here.
   */
  const textSurfaces = (payload: string): string[] => {
    const p = encodeURIComponent(payload);
    const g = world.groups.priv.id;
    return [
      `/api/v1/search?q=${p}`,
      `/api/v1/users?q=${p}&messageableBy=me`,
      `/api/v1/users?q=${p}&inGroup=${g}`,
      `/api/v1/groups?q=${p}`,
      `/api/v1/groups/${g}/members?q=${p}`,
      // D8: `{ref}` takes a slug in the same segment as an id, so the payload
      // reaches the lookup as a PATH parameter and not only as a query one.
      `/api/v1/groups/${p}`,
    ];
  };

  /**
   * THE TYPED SURFACES: an enum, an opaque cursor, an integer. §1.4 makes an
   * unparseable value a `400` BEFORE any handler runs, so `zq` is refused here
   * on purpose and these cannot be part of the "only for the NUL" control.
   * They are still swept for injection, because a 400 is only correct if the
   * value never reached SQL — and a 500 would say it did.
   */
  const surfaces = (payload: string): string[] => {
    const p = encodeURIComponent(payload);
    return [
      ...textSurfaces(payload),
      `/api/v1/feed?sort=${p}`,
      `/api/v1/groups?cursor=${p}`,
      `/api/v1/groups?limit=${p}`,
      `/api/v1/events?group=${p}`,
    ];
  };

  it("survives every payload on every user-controlled query surface", async () => {
    const before = await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM posts`;
    const failures: string[] = [];

    for (const payload of INJECTIONS) {
      for (const url of surfaces(payload)) {
        for (const cookie of [null, world.actor.member!.cookie]) {
          const res = await get(url, cookie);
          if (res.statusCode < 500) continue;
          failures.push(
            `${res.statusCode} ${url} payload=${JSON.stringify(payload)} ` +
              `signedIn=${cookie !== null} body=${res.body.slice(0, 200)}`,
          );
        }
      }
    }

    const after = await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM posts`;
    expect(after[0]!.n, "a payload changed the database").toBe(before[0]!.n);
    expect(failures, "a payload produced a server error").toEqual([]);
  }, 300_000);

  /**
   * RE-TRIAGED. This assertion used to be `knownFailures.length > 0` — it
   * counted the surfaces where a NUL byte produced a 500 and demanded the
   * number stay above zero, with the note "the NUL-byte 500 changed shape —
   * re-triage it". That is what a defect assertion is for, and the defect has
   * since been fixed: `src/http/nul.ts` rejects the byte in a `preValidation`
   * hook, so the count went to zero and the guard fired.
   *
   * WHAT IT WAS GUARDING, and what this now asserts instead. A NUL byte was
   * never an injection — the parameter was correctly bound and the statement
   * never ran. The defect was that Postgres cannot encode `\u0000` in a `text`
   * value, so the driver threw AFTER the handler had done its work and the
   * error handler logged an unhandled 5xx: `?q=%00` was a log-flood button
   * anyone on the internet could hold down, and indistinguishable in the logs
   * from a real fault. So the property to hold is not "no 500" (the loop above
   * covers that for every payload) but "the request is REFUSED, as malformed
   * input, before it reaches the driver, on every surface".
   *
   * Both halves are asserted, because "everything 400s" would also pass on a
   * guard that rejected every request: the same surfaces with the same payload
   * minus the NUL byte must still be served.
   */
  it("refuses a NUL byte as malformed input on every surface, and only for the NUL", async () => {
    const rejected: string[] = [];
    const wrong: string[] = [];
    const collateral: string[] = [];

    for (const url of surfaces(NUL_PAYLOAD)) {
      const res = await get(url, world.actor.member!.cookie);
      const body = res.json<{ error?: { code?: string } }>();
      if (res.statusCode === 400 && body.error?.code === "badRequest") {
        rejected.push(url);
      } else {
        wrong.push(`${res.statusCode} ${url} body=${res.body.slice(0, 120)}`);
      }
    }

    /**
     * The control: the same FREE-TEXT surfaces, the same payload without the
     * NUL. It has to be the free-text set — a `400` on `?limit=zq` is §1.4
     * doing its job, not the guard over-reaching, and including it would make
     * this control assert the opposite of the contract.
     */
    for (const url of textSurfaces("zq")) {
      const res = await get(url, world.actor.member!.cookie);
      if (res.statusCode === 400) collateral.push(`${res.statusCode} ${url}`);
    }

    expect(wrong, "a NUL byte was not refused as malformed input").toEqual([]);
    expect(rejected.length).toBe(surfaces(NUL_PAYLOAD).length);
    expect(collateral, "the guard refused a request carrying no NUL byte").toEqual([]);
  }, 120_000);

  it("never widens a result set past the viewer's rights", async () => {
    // The classic tautology. If any of these smuggled a row out, the canary
    // for a private or secret artefact appears in an anonymous response.
    const forbidden = [
      "zqprivpost",
      "zqsecpost",
      "zqsecgroup",
      "zqhiddenchildpost",
      "zqhiddenchild",
      "zqdmbody",
    ];
    for (const payload of INJECTIONS) {
      for (const url of surfaces(payload)) {
        const res = await get(url, null);
        const body = res.body.toLowerCase();
        for (const token of forbidden) {
          expect(body, `${token} leaked via ${url}`).not.toContain(token);
        }
      }
    }
  }, 300_000);
});


describe("a SECRET sub-group hides inside a PUBLIC parent", () => {
  it("is absent from the parent's sub-group listing for a non-member", async () => {
    for (const key of ["anon", "outsider", "pending", "banned", "expelled"]) {
      // `GET /theta/groups/:id/sub-groups` is `?parent=` on the one collection.
      const res = await get(
        `/api/v1/groups?parent=${publicParentId}&limit=100`,
        world.actor[key]?.cookie ?? null,
      );
      expect(res.body.toLowerCase(), `${key} saw the secret sub-group`).not.toContain(
        "zqhiddenchild",
      );
    }
  });

  it("is absent from the groups listing, search and locations", async () => {
    for (const url of [
      "/api/v1/groups?limit=100",
      "/api/v1/groups?q=zq&limit=100",
      "/api/v1/search?q=zqhiddenchild",
      "/api/v1/group-locations",
      "/api/v1/groups?member=me&limit=100",
    ]) {
      const res = await get(url, world.actor.outsider!.cookie);
      expect(res.body.toLowerCase(), `leaked via ${url}`).not.toContain(
        "zqhiddenchild",
      );
    }
  });

  /**
   * FLIPPED ON PURPOSE BY OSO-932. This used to assert a 404 on the random id
   * too: a secret group hid its existence outright. A Skjult group opens its
   * SHELL — never its posts — for anybody holding that id, like a private
   * group's. The SLUG arm of `{ref}` (D8) is a guessable legacy address and
   * still answers exactly what a group that never existed answers.
   */
  it("opens the shell by its random id, posts locked, and 404s by slug like no group at all", async () => {
    const shell = await get(`/api/v1/groups/${secretChildId}`, world.actor.outsider!.cookie);
    expect(shell.statusCode).toBe(200);
    expect(shell.json().data.can.readContent).toBe(false);
    expect(shell.body.toLowerCase()).not.toContain("zqhiddenchildpost");
    expect(
      (await get(`/api/v1/groups/${secretChildId}/posts`, world.actor.outsider!.cookie))
        .statusCode,
    ).toBe(404);

    /**
     * BYTE-IDENTICAL, once `meta.requestId` is masked. The v1 envelope carries
     * a per-request id (§1.1) that is different on every response by design, so
     * comparing raw bodies would fail for a reason that is not a leak. Nothing
     * else in a 404 body varies.
     */
    const strip = (b: string) => b.replace(/"requestId":"[^"]*"/, '"requestId":"*"');
    const realSlug = await get("/api/v1/groups/zqhiddenchild", world.actor.outsider!.cookie);
    const fakeSlug = await get("/api/v1/groups/zqnothinghere", world.actor.outsider!.cookie);
    expect(realSlug.statusCode).toBe(404);
    expect(strip(realSlug.body)).toBe(strip(fakeSlug.body));
  });
});


describe("banned and expelled members lose access", () => {
  const group = () => world.groups.priv;

  it("cannot read the group's content", async () => {
    for (const key of ["banned", "expelled", "pending"]) {
      const cookie = world.actor[key]!.cookie;
      for (const url of [
        `/api/v1/groups/${group().id}/posts`,
        `/api/v1/groups/${group().id}/members`,
        `/api/v1/groups/${group().id}/documents`,
        `/api/v1/posts/${group().rootPostId}`,
        `/api/v1/posts/${group().rootPostId}/comments`,
      ]) {
        const res = await get(url, cookie);
        expect(res.body.toLowerCase(), `${key} read ${url}`).not.toContain(
          "zqprivpost",
        );
        expect(res.body.toLowerCase(), `${key} read ${url}`).not.toContain(
          "zqprivcomment",
        );
      }
    }
  });

  it("cannot write into it", async () => {
    for (const key of ["banned", "expelled", "pending", "outsider"]) {
      const cookie = world.actor[key]!.cookie;
      const post = await send(
        "POST",
        `/api/v1/groups/${group().id}/posts`,
        { bodyMarkdown: `zqintrusion-${key}` },
        cookie,
      );
      expect(post.statusCode, `${key} posted into a group it cannot read`)
        .toBeGreaterThanOrEqual(400);

      const comment = await send(
        "POST",
        `/api/v1/posts/${group().rootPostId}/comments`,
        { bodyMarkdown: `zqintrusion-${key}` },
        cookie,
      );
      expect(comment.statusCode, `${key} commented`).toBeGreaterThanOrEqual(400);

      const react = await send(
        "PUT",
        `/api/v1/posts/${group().rootPostId}/reaction`,
        { emoji: "❤️" },
        cookie,
      );
      expect(react.statusCode, `${key} reacted`).toBeGreaterThanOrEqual(400);
    }

    const rows = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM posts WHERE body_raw LIKE 'zqintrusion%'`;
    expect(rows[0]!.n, "an intrusion landed in the database").toBe(0);

    /**
     * THE POSITIVE CONTROL, and it is what keeps the three assertions above
     * from being satisfied by a malformed request body.
     *
     * `toBeGreaterThanOrEqual(400)` is true of a `422` for the wrong field
     * name just as it is true of a `403` for the wrong principal, and "no row
     * was written" is true when NOBODY can write. So the same three calls are
     * made by an ACTIVE MEMBER of the same group, with the same body shapes:
     * if they do not succeed, the refusals above are measuring the request
     * shape rather than the permission.
     */
    const member = world.actor.member!.cookie;
    const ok = await send(
      "POST",
      `/api/v1/groups/${group().id}/posts`,
      { bodyMarkdown: "zqcontrolpost" },
      member,
    );
    expect(ok.statusCode, `the control write was refused: ${ok.body.slice(0, 200)}`).toBe(
      201,
    );
    const okComment = await send(
      "POST",
      `/api/v1/posts/${group().rootPostId}/comments`,
      { bodyMarkdown: "zqcontrolcomment" },
      member,
    );
    expect(okComment.statusCode).toBe(201);
    const okReact = await send(
      "PUT",
      `/api/v1/posts/${group().rootPostId}/reaction`,
      { emoji: "❤️" },
      member,
    );
    expect(okReact.statusCode).toBe(200);
  });
});


describe("a blocked user cannot reach the blocker", () => {
  it("keeps a blocked sender's conversation out of the blocker's inbox", async () => {
    const dmc = world.actor.dmc!;
    const dma = world.actor.dma!;

    const created = await send(
      "POST",
      "/api/v1/conversations",
      { participantIds: [dma.id], bodyMarkdown: "zqblockedmessage" },
      dmc.cookie,
    );
    // The block is SILENT by design: the sender is not told. What matters is
    // that it never surfaces on the other side.
    expect([200, 201, 403, 404, 422]).toContain(created.statusCode);

    const inbox = await get("/api/v1/conversations", dma.cookie);
    expect(inbox.body.toLowerCase(), "a blocked sender reached the inbox").not.toContain(
      "zqblockedmessage",
    );

    // `GET /theta/conversations/unread-count` is a badge on `GET /me` (§2.14).
    const me = await get("/api/v1/me", dma.cookie);
    expect(
      me.json<{ data: { badges: { unreadConversationCount: number } } }>().data.badges
        .unreadConversationCount,
    ).toBe(0);

    const notifications = await get("/api/v1/notifications", dma.cookie);
    expect(notifications.body.toLowerCase()).not.toContain("zqblockedmessage");
  });

  it("does not let a blocked user read the blocker's private data", async () => {
    const dmc = world.actor.dmc!;
    for (const url of [
      `/api/v1/conversations/${world.conversationId}`,
      `/api/v1/conversations/${world.conversationId}/messages`,
      `/api/v1/conversations/${world.conversationId}/participants`,
      `/api/v1/users/${world.actor.dma!.id}/messaging`,
      `/api/v1/users/${world.actor.dma!.id}`,
    ]) {
      const res = await get(url, dmc.cookie);
      expect(res.body.toLowerCase(), `leaked via ${url}`).not.toContain("zqdmbody");
      expect(res.body.toLowerCase(), `leaked via ${url}`).not.toContain("zqdmamail");
    }
  });
});


describe("identifiers cannot be confused across containers", () => {
  /**
   * Every `:id` in the route table, pointed at an object of the WRONG kind or
   * from a group the caller cannot see. A handler that trusts the id instead
   * of re-deriving the container is the classic IDOR, and the denormalised
   * `posts.group_id` is exactly the field such a handler would skip.
   */
  it("refuses a private group's post id on every post-scoped route", async () => {
    const priv = world.groups.priv;
    const outsider = world.actor.outsider!.cookie;
    for (const url of [
      `/api/v1/posts/${priv.rootPostId}`,
      `/api/v1/posts/${priv.rootPostId}/comments`,
      // `/comments/:n/replies` at any depth is the same operation (§2.14).
      `/api/v1/posts/${priv.commentId}/comments`,
      `/api/v1/posts/${priv.rootPostId}/reactions`,
      `/api/v1/posts/${priv.rootPostId}/flags`,
    ]) {
      const res = await get(url, outsider);
      const body = res.body.toLowerCase();
      expect(body, `leaked via ${url}`).not.toContain("zqprivpost");
      expect(body, `leaked via ${url}`).not.toContain("zqprivcomment");
      expect(body, `leaked via ${url}`).not.toContain("zqprivgroup");
    }
  });

  it("refuses a conversation id on the group-scoped routes and vice versa", async () => {
    const outsider = world.actor.outsider!.cookie;
    // A conversation id where a group id is expected.
    const asGroup = await get(
      `/api/v1/groups/${world.conversationId}/posts`,
      outsider,
    );
    expect(asGroup.body.toLowerCase()).not.toContain("zqdmbody");

    // A group id where a conversation id is expected.
    const asConversation = await get(
      `/api/v1/conversations/${world.groups.priv.id}`,
      outsider,
    );
    expect(asConversation.body.toLowerCase()).not.toContain("zqprivpost");
  });

  it("refuses a foreign event id on a group's event routes", async () => {
    const outsider = world.actor.outsider!.cookie;
    for (const url of [
      `/api/v1/events/${world.groups.sec.eventId}`,
      `/api/v1/events/${world.groups.sec.eventId}/rsvps`,
      `/api/v1/events/${world.groups.sec.eventId}/posts`,
    ]) {
      const res = await get(url, outsider);
      const body = res.body.toLowerCase();
      const found = (body.match(CANARY_RE) ?? []).filter((t) =>
        t.startsWith("zqsec"),
      );
      expect(found, `leaked via ${url}`).toEqual([]);
    }
  });
});

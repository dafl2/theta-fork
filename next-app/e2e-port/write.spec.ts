import { test, expect } from "@playwright/test";
import {
  API,
  dataOf,
  expectJson,
  pageOf,
  TEST_EMAIL,
  writeHeaders,
  sharedApi,
} from "./helpers";

/**
 * Write paths against the new backend. These are the specs that answer "is this
 * a working app", not just "does it render" — a read-only stage proves very
 * little about a port.
 *
 * They write into the migrated corpus on the port stage, which is expected: it
 * is a stage, and every row is tagged with E2E_MARK so it can be found later.
 * Group 44 (Albumklubben) is public and the seeded account is a member.
 *
 * EVERY ROUTE IN THIS FILE MOVED, AND SO DID THE CSRF STORY
 *     POST   /posts.json                    ->  POST   /api/v1/groups/{ref}/posts
 *     GET    /theta/posts/{id}              ->  GET    /api/v1/posts/{id}
 *     POST   /theta/topics/{id}/comments    ->  POST   /api/v1/posts/{id}/comments
 *     GET    /theta/topics/{id}/comments    ->  GET    /api/v1/posts/{id}/comments
 *     DELETE /theta/posts/{id}              ->  DELETE /api/v1/posts/{id}
 *
 * The old suite fetched a fresh CSRF token before EVERY mutation, because the
 * legacy double-submit token rotated and reusing one started answering 400
 * after a few calls. There is no token here: `X-Theta-Client` plus an Origin
 * allowlist is the whole defence (D6), it does not rotate, and it is sent by
 * `writeHeaders()`. What replaced the token as the per-request thing is the
 * `Idempotency-Key` (D13) — which is not a defence at all but a REPLAY rule,
 * and the last test below is what pins it.
 *
 * `category` and `raw` are gone with the Discourse shape: the group is the URL
 * and the body field is `bodyMarkdown`.
 */
const GROUP = { id: 44, slug: "albumklubben" };
/** Private, and the seeded account is deliberately not a member. */
const FOREIGN_GROUP_ID = 9242;
const E2E_MARK = "e2e-portstage";

interface PostDoc {
  id: number;
  bodyHtml: string;
  group: { id: number; slug: string };
}

test("a signed-in member can create a post, comment on it, and delete it", async () => {
  const request = await sharedApi();

  // --- create -------------------------------------------------------------
  const body = `${E2E_MARK}: automatiseret test ${Date.now()}`;
  const created = await request.post(`${API}/groups/${GROUP.id}/posts`, {
    headers: writeHeaders(),
    data: { bodyMarkdown: body },
  });
  expect(
    created.status(),
    `create post: ${(await created.text()).slice(0, 300)}`,
  ).toBe(201);

  const post = await dataOf<PostDoc>(created, "the created post");
  expect(post.id, "created post must come back with an id").toBeTruthy();
  expect(
    post.group.id,
    "the group is the URL, so the answer must name it",
  ).toBe(GROUP.id);

  // --- read back ----------------------------------------------------------
  const fetched = await request.get(`${API}/posts/${post.id}`);
  expect(fetched.status()).toBe(200);
  const read = await dataOf<PostDoc>(fetched, "the post read back");
  expect(read.bodyHtml).toContain(E2E_MARK);

  // --- comment ------------------------------------------------------------
  const commentBody = `${E2E_MARK}: en kommentar`;
  const comment = await request.post(`${API}/posts/${post.id}/comments`, {
    headers: writeHeaders(),
    data: { bodyMarkdown: commentBody },
  });
  expect(
    comment.status(),
    `comment on post ${post.id}: ${(await comment.text()).slice(0, 300)}`,
  ).toBe(201);

  const comments = await request.get(`${API}/posts/${post.id}/comments`);
  expect(comments.status()).toBe(200);
  const { items } = await pageOf<{ bodyHtml: string }>(comments, "the thread");
  expect(items.map((c) => c.bodyHtml).join("\n")).toContain("en kommentar");

  // --- clean up -----------------------------------------------------------
  // Soft delete, and 204 with no body: the row stays so the thread above it
  // does not lose its shape.
  const deleted = await request.delete(`${API}/posts/${post.id}`, {
    headers: writeHeaders({ json: false }),
  });
  expect(deleted.status()).toBe(204);

  const gone = await request.get(`${API}/posts/${post.id}`);
  expect(
    gone.status(),
    "a deleted post is a 404, like one that never existed",
  ).toBe(404);
});

test("an anonymous caller cannot write", async ({ request }) => {
  const res = await request.post(`${API}/groups/${GROUP.id}/posts`, {
    headers: writeHeaders(),
    data: { bodyMarkdown: `${E2E_MARK}: skal afvises` },
  });
  // 401 `unauthenticated`, not the legacy 403 `not_signed_in` (D7).
  expect(res.status(), "anonymous post creation must be refused").toBe(401);
});

/**
 * THE CSRF REPLACEMENT, ASSERTED DIRECTLY.
 *
 * A cookie-authenticated mutation with no `X-Theta-Client` is
 * `403 clientHeaderRequired`. That header is the entire defence against a
 * cross-site form — an HTML form cannot set one and a cross-site `fetch` that
 * does triggers a preflight this service refuses — so a deploy that stopped
 * enforcing it would leave no other trace. It replaced a rotating token, which
 * means nothing in this suite fetches one and nothing would notice the guard
 * going quiet.
 */
test("a mutation without X-Theta-Client is refused", async () => {
  const request = await sharedApi();
  const res = await request.post(`${API}/groups/${GROUP.id}/posts`, {
    headers: {
      "content-type": "application/json",
      "idempotency-key": `${E2E_MARK}-noheader`,
    },
    data: { bodyMarkdown: `${E2E_MARK}: skal afvises` },
  });
  expect(res.status(), "no X-Theta-Client must not be accepted").toBe(403);
  const body = (await expectJson(res, "the refusal")) as {
    error?: { code?: string };
  };
  expect(body.error?.code).toBe("clientHeaderRequired");
});

test("a member cannot post into a group they do not belong to", async () => {
  const request = await sharedApi();
  const res = await request.post(`${API}/groups/${FOREIGN_GROUP_ID}/posts`, {
    headers: writeHeaders(),
    data: { bodyMarkdown: `${E2E_MARK}: skal afvises` },
  });
  /**
   * 403 AND NOT 404, and the difference is the whole of §1.5: a non-member of
   * a PRIVATE group is looking at that group's shell right now, so answering
   * their post attempt with a 404 would invent a secret out of a group in
   * front of them. (A SECRET group still 404s, from the guard.) The read of
   * the same group's posts IS a 404 — `visibility.spec.ts` asserts that.
   */
  expect(res.status(), `non-member write must be refused (${TEST_EMAIL})`).toBe(
    403,
  );
  const body = (await expectJson(res, "the refusal")) as {
    error?: { code?: string };
  };
  expect(body.error?.code).toBe("membershipRequired");
});

/**
 * D13, end to end. The `Idempotency-Key` is what makes a retried POST safe —
 * the composer's retry, a flaky mobile connection, a double tap — and its two
 * halves are only observable against a real server:
 *
 *   same key + same body  ->  the ORIGINAL post, and `meta.idempotentReplay`
 *   same key + other body ->  409, so a key cannot be reused for a new write
 *
 * Without the replay arm a retry writes the post twice; without the 409 arm a
 * client that recycles keys silently gets someone else's stored answer.
 */
test("a replayed Idempotency-Key returns the original post, and a reused one is a 409", async () => {
  const request = await sharedApi();
  const key = `${E2E_MARK}-idem-${Date.now()}`;
  const body = `${E2E_MARK}: idempotens ${Date.now()}`;

  const first = await request.post(`${API}/groups/${GROUP.id}/posts`, {
    headers: writeHeaders({ idempotencyKey: key }),
    data: { bodyMarkdown: body },
  });
  expect(
    first.status(),
    `first write: ${(await first.text()).slice(0, 300)}`,
  ).toBe(201);
  const original = await dataOf<PostDoc>(first, "the first write");

  const replay = await request.post(`${API}/groups/${GROUP.id}/posts`, {
    headers: writeHeaders({ idempotencyKey: key }),
    data: { bodyMarkdown: body },
  });
  expect(replay.status(), "a replay repeats the stored status").toBe(201);
  const replayBody = (await expectJson(replay, "the replay")) as {
    data: PostDoc;
    meta?: { idempotentReplay?: boolean };
  };
  expect(replayBody.data.id, "a replay must not write a second post").toBe(
    original.id,
  );
  expect(
    replayBody.meta?.idempotentReplay,
    "the replay says so in meta, so a client can tell the two apart",
  ).toBe(true);

  const reused = await request.post(`${API}/groups/${GROUP.id}/posts`, {
    headers: writeHeaders({ idempotencyKey: key }),
    data: { bodyMarkdown: `${body} — noget andet` },
  });
  expect(reused.status(), "the same key with a different body is a 409").toBe(
    409,
  );

  await request.delete(`${API}/posts/${original.id}`, {
    headers: writeHeaders({ json: false }),
  });
});

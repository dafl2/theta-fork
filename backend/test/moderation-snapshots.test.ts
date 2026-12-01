import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { seedEvent, seedEventComment } from "./events-fixtures.ts";
import { signIn } from "./groups-factories.ts";

/**
 * THE COPY A REPORT KEEPS — OSO-699.
 *
 * OSO-696 made an author's own delete erase the words. That is right for
 * everybody but the moderators of a report still waiting on them: somebody
 * reported for harassment could delete the evidence before anyone looked, and
 * the queue showed the report with nothing in it. So a member's report takes
 * a copy of what it reports, the scrub does not reach it, and the queue shows
 * it — labelled as a copy — once the author has deleted the original.
 */

let app: FastifyInstance;

let author: SeededUser;
let reporter: SeededUser;
let moderator: SeededUser;

let group: SeededGroup;

const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  author = await createUser({ name: "Chikanerende Forfatter" });
  reporter = await createUser({ name: "Anmelder" });
  moderator = await createUser({ name: "Moderator" });

  group = await createGroup({ privacyLevel: "private_group", slug: uniq("kopi") });
  await admin`UPDATE groups SET allow_anonymous_posts = true WHERE id = ${group.id}`;
  for (const [user, role] of [
    [author, "member"],
    [reporter, "member"],
    [moderator, "moderator"],
  ] as const) {
    await createMembership(user.id, group.id, { role });
  }
  for (const user of [author, reporter, moderator]) {
    cookies[user.id] = await signIn(user.id);
  }
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

const send = (
  method: "POST" | "PATCH" | "DELETE",
  url: string,
  user: SeededUser,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    method,
    url,
    headers: {
      cookie: cookies[user.id]!,
      ...CLIENT,
      "idempotency-key": randomUUID(),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

async function seedPost(input: {
  bodyRaw: string;
  title?: string | null;
  parentId?: number | null;
  isAnonymous?: boolean;
}): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO posts (container_type, container_id, group_id, parent_id,
                       author_id, title, body_raw, body_html, is_anonymous,
                       published_at)
    VALUES ('group', ${group.id}, ${group.id}, ${input.parentId ?? null},
            ${author.id}, ${input.title ?? null}, ${input.bodyRaw},
            ${`<p>${input.bodyRaw}</p>`}, ${input.isAnonymous ?? false}, now())
    RETURNING id`;
  return Number(rows[0]!.id);
}

async function report(postId: number): Promise<number> {
  const res = await send("POST", `/api/v1/posts/${postId}/flags`, reporter, {
    reason: "Chikane",
  });
  expect(res.statusCode).toBe(201);
  return res.json().data.id as number;
}

async function snapshotOf(flagId: number) {
  const [row] = await admin<
    { snapshot_title: string | null; snapshot_body_html: string | null }[]
  >`SELECT snapshot_title, snapshot_body_html FROM moderation_flags WHERE id = ${flagId}`;
  return row!;
}

async function queueRow(flagId: number) {
  const res = await app.inject({
    method: "GET",
    url: `/api/v1/groups/${group.slug}/flags?status=all&limit=100`,
    headers: { cookie: cookies[moderator.id]! },
  });
  expect(res.statusCode).toBe(200);
  const rows = res.json().data as {
    id: number;
    content: Record<string, any>;
    reportedCopy: Record<string, unknown> | null;
  }[];
  const row = rows.find((r) => r.id === flagId);
  expect(row).toBeDefined();
  return row!;
}

describe("the copy a member's report takes", () => {
  it("is what was reported, and survives the author editing and then deleting it", async () => {
    const postId = await seedPost({
      title: "Om dig",
      bodyRaw: "Du er en idiot",
    });
    const flagId = await report(postId);

    expect(await snapshotOf(flagId)).toEqual({
      snapshot_title: "Om dig",
      snapshot_body_html: "<p>Du er en idiot</p>",
    });

    // Tidying the evidence first, then withdrawing it: the copy is of what
    // the member reported, not of what the author left behind.
    expect(
      (await send("PATCH", `/api/v1/posts/${postId}`, author, { bodyMarkdown: "Hej" }))
        .statusCode,
    ).toBe(200);
    expect((await send("DELETE", `/api/v1/posts/${postId}`, author)).statusCode).toBe(204);

    // OSO-696's scrub ran — the post itself holds nothing — and left the copy.
    const [post] = await admin<{ body_raw: string; title: string | null }[]>`
      SELECT body_raw, title FROM posts WHERE id = ${postId}`;
    expect(post).toEqual({ body_raw: "", title: null });
    expect(await snapshotOf(flagId)).toEqual({
      snapshot_title: "Om dig",
      snapshot_body_html: "<p>Du er en idiot</p>",
    });

    const row = await queueRow(flagId);
    expect(row.content.state).toBe("removed");
    expect(row.content.removed.bodyHtml).toBe("");
    expect(row.content.removed.author.id).toBe(author.id);
    expect(row.reportedCopy).toEqual({
      because: "deleted",
      title: "Om dig",
      bodyHtml: "<p>Du er en idiot</p>",
    });
  });

  /**
   * AN EDIT IS THE QUIETER WAY TO TIDY THE EVIDENCE: the post stays, and the
   * card would show the moderator the harmless new text. So the copy is shown
   * whenever the post no longer says what was reported.
   */
  it("is shown when the author EDITED the post after it was reported", async () => {
    const postId = await seedPost({ title: "Om dig", bodyRaw: "Du er en idiot" });
    const flagId = await report(postId);
    expect((await queueRow(flagId)).reportedCopy).toBeNull();

    expect(
      (await send("PATCH", `/api/v1/posts/${postId}`, author, {
        title: "Hej",
        bodyMarkdown: "Hav en god dag",
      })).statusCode,
    ).toBe(200);

    const row = await queueRow(flagId);
    expect(row.content.state).toBe("post");
    expect(row.content.post.bodyHtml).toContain("Hav en god dag");
    expect(row.reportedCopy).toEqual({
      because: "edited",
      title: "Om dig",
      bodyHtml: "<p>Du er en idiot</p>",
    });
  });

  it("keeps a COMMENT's words as well", async () => {
    const root = await seedPost({ title: "Tråden", bodyRaw: "Åbning" });
    const comment = await seedPost({ bodyRaw: "Grim kommentar", parentId: root });
    const flagId = await report(comment);

    expect((await send("DELETE", `/api/v1/posts/${comment}`, author)).statusCode).toBe(204);

    const row = await queueRow(flagId);
    expect(row.content.removed.isComment).toBe(true);
    expect(row.reportedCopy).toEqual({
      because: "deleted",
      title: null,
      bodyHtml: "<p>Grim kommentar</p>",
    });
  });

  /**
   * THE COPY MUST SURVIVE ITS CONTAINER (OSO-699 review). A flag on a post in
   * an EVENT stays in the group's queue after the event is deleted, but
   * `hydrateFlaggedContent` can no longer read the row (`postContainerVisible`
   * filters a deleted event), so `content` is `null` — and the copy on the
   * flag row is then the ONLY evidence left. Suppressing it exactly there
   * would defeat the point of taking it.
   */
  it("is shown as 'unavailable' when the flagged row's EVENT container is deleted", async () => {
    const event = await seedEvent({ authorId: moderator.id, groupIds: [group.id] });
    const commentId = await seedEventComment({
      eventId: event.id,
      groupId: group.id,
      authorId: author.id,
      body: "Chikane i begivenheden",
    });
    const flagId = await report(commentId);

    await admin`UPDATE events SET deleted_at = now() WHERE id = ${event.id}`;

    const row = await queueRow(flagId);
    expect(row.content).toBeNull();
    expect(row.reportedCopy).toEqual({
      because: "unavailable",
      title: null,
      bodyHtml: "<p>Chikane i begivenheden</p>",
    });
  });

  /**
   * THE AUTHOR'S ERASURE MUST NOT REWRITE WHAT THEY DID. Both `author_id` and
   * `deleted_by_id` are `ON DELETE SET NULL`, so after the account is erased
   * the id comparison alone reads NULL — and the queue would fall through to
   * the text comparison and claim the author EDITED the post they deleted.
   * The scrubbed, id-less row is recognised as author-deleted instead.
   */
  it("still says 'deleted' after the author's account is erased", async () => {
    const postId = await seedPost({ title: "Om dig", bodyRaw: "Du er en idiot" });
    const flagId = await report(postId);
    expect((await send("DELETE", `/api/v1/posts/${postId}`, author)).statusCode).toBe(204);

    // What `ON DELETE SET NULL` leaves of the row once the author's `users`
    // row is gone — written directly so the shared `author` fixture survives
    // the rest of the file.
    await admin`UPDATE posts SET author_id = NULL, deleted_by_id = NULL WHERE id = ${postId}`;

    const row = await queueRow(flagId);
    expect(row.content.state).toBe("removed");
    expect(row.reportedCopy).toMatchObject({ because: "deleted" });
  });

  /**
   * "EDITED" IS THE AUTHOR'S ACT, NOT THE MACHINE'S. The claim rests on
   * `posts.edited_at`, which `updatePostBody` writes alongside the body — a
   * mechanical re-render that rewrites `body_html` without one must not flip
   * every open report to a false author-blaming "edited".
   */
  it("does not blame the author for a re-rendered body they never edited", async () => {
    const postId = await seedPost({ bodyRaw: "Du er en idiot" });
    const flagId = await report(postId);

    // A re-render: the stored HTML changes, `edited_at` does not.
    await admin`UPDATE posts SET body_html = '<p>Du er en <em>idiot</em></p>' WHERE id = ${postId}`;

    expect((await queueRow(flagId)).reportedCopy).toBeNull();
  });

  /**
   * A MODERATOR'S REMOVAL IS NOT SCRUBBED (OSO-696), so the post's own words
   * are still there and they are the record — the copy would only repeat them.
   */
  it("is not shown when a moderator removed the post as it was reported", async () => {
    const postId = await seedPost({ bodyRaw: "Som anmeldt" });
    const flagId = await report(postId);

    expect(
      (await send("POST", `/api/v1/flags/${flagId}/delete-post`, moderator, {}))
        .statusCode,
    ).toBe(200);

    const row = await queueRow(flagId);
    expect(row.content.removed.bodyHtml).toBe("<p>Som anmeldt</p>");
    expect(row.reportedCopy).toBeNull();
  });

  it("is not taken for an automatic flag: nobody reported anything", async () => {
    const g = await createGroup({ privacyLevel: "public_group", slug: uniq("auto") });
    await admin`UPDATE groups SET moderation_mode = 'approval_mode' WHERE id = ${g.id}`;
    await createMembership(author.id, g.id, { role: "member" });

    const res = await send("POST", `/api/v1/groups/${g.slug}/posts`, author, {
      bodyMarkdown: "Venter på godkendelse",
    });
    expect(res.statusCode).toBe(201);

    const flags = await admin<
      { is_automatic: boolean; snapshot_title: string | null; snapshot_body_html: string | null }[]
    >`SELECT is_automatic, snapshot_title, snapshot_body_html
        FROM moderation_flags WHERE group_id = ${g.id}`;
    expect(flags).toEqual([
      { is_automatic: true, snapshot_title: null, snapshot_body_html: null },
    ]);
  });

  /**
   * THE COPY IS WORDS AND NOTHING ELSE. Who wrote them stays on the post row,
   * which the scrub leaves alone, so an anonymous post's copy is shown under
   * exactly the rules its removed row always was: no author, and the opaque
   * per-group ref for the moderator.
   */
  it("names nobody for an ANONYMOUS post", async () => {
    const postId = await seedPost({ bodyRaw: "Anonym chikane", isAnonymous: true });
    const flagId = await report(postId);
    const before = (await queueRow(flagId)).content.post;
    expect(before.author).toBeNull();

    expect((await send("DELETE", `/api/v1/posts/${postId}`, author)).statusCode).toBe(204);

    const row = await queueRow(flagId);
    expect(row.reportedCopy).toMatchObject({
      because: "deleted",
      bodyHtml: "<p>Anonym chikane</p>",
    });
    expect(row.content.removed).toMatchObject({
      author: null,
      isAnonymous: true,
      anonymousAuthorRef: before.anonymousAuthorRef,
    });
    expect(JSON.stringify(row)).not.toContain("Chikanerende");

    const columns = await admin<{ column_name: string }[]>`
      SELECT column_name FROM information_schema.columns
       WHERE table_name = 'moderation_flags' AND column_name LIKE 'snapshot%'
       ORDER BY column_name`;
    expect(columns.map((c) => c.column_name)).toEqual([
      "snapshot_body_html",
      "snapshot_title",
    ]);
  });
});

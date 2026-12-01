import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import { QUEUES, RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
import { buildServer } from "../src/server.ts";
import { as, createSignedInUser, signIn, type Session } from "./auth-helpers.ts";
import { admin, createGroup, createMembership, createPost, uniq, type SeededGroup, type SeededUser } from "./factories.ts";
import {
  FRONTEND,
  restoreEnv,
  appCall,
  appToken,
  consent,
  createConnectedApp,
  installedGroup,
  install,
  setWebhookUrl,
  type SeededApp,
} from "./interop-app-fixtures.ts";

/**
 * COMMENTING THROUGH THE APP API (OSO-1192): `POST /app/posts/:id/comments`
 * writes a comment as a consenting member or as the app's bot, through the
 * same `createComment` the web's route uses, in an installed group only.
 */

const saved = { THETA_INTEROP: process.env.THETA_INTEROP, FRONTEND_URL: process.env.FRONTEND_URL };

let server: FastifyInstance;
let queue: RecordingQueue;
let vores: SeededApp;
let token: string;
let group: SeededGroup; // public, installed
let member: SeededUser; // consented to posts
let memberSession: Session;

beforeAll(async () => {
  process.env.THETA_INTEROP = "1";
  process.env.FRONTEND_URL = FRONTEND;
  resetConfig();
  queue = new RecordingQueue();
  setJobQueue(queue);
  server = await buildServer();

  vores = await createConnectedApp({ name: "Vores DN" });
  token = await appToken(server, vores);
  group = await installedGroup(vores, { name: "Albumklubben" });
  member = await createSignedInUser({ name: "Anna Nielsen" });
  await createMembership(member.id, group.id);
  await consent(member.id, vores.id);
  memberSession = await signIn(server, member.email);
});

afterAll(async () => {
  await server.close();
  restoreEnv(saved);
  resetConfig();
});

function commentOn(parentId: number | string, payload: Record<string, unknown>) {
  return appCall(server, token, "POST", `/posts/${parentId}/comments`, payload);
}

const asMember = (user: SeededUser = member) => ({ type: "user", sub: String(user.id) });

async function row(id: string | number) {
  const [r] = await admin<
    { author_id: string; via_app_id: string | null; parent_id: string | null; hidden_at: Date | null; body_raw: string }[]
  >`SELECT author_id, via_app_id, parent_id, hidden_at, body_raw FROM posts WHERE id = ${Number(id)}`;
  return r!;
}

async function commentCount(parentId: number): Promise<number> {
  const [r] = await admin<{ n: number }[]>`SELECT count(*)::int AS n FROM posts WHERE parent_id = ${parentId}`;
  return r!.n;
}

const commentUrl = (groupId: number, rootId: number, id: string) =>
  `${FRONTEND}/grupper/${groupId}/opslag/${rootId}#kommentar-${id}`;

describe("POST /app/posts/:id/comments", () => {
  it("comments as a consenting member, via the app, and the thread shows it", async () => {
    const root = await createPost({ groupId: group.id, authorId: member.id, bodyRaw: "Næste plade?" });
    const res = await commentOn(root, { author: asMember(), body: "Jeg tager **Kind of Blue** med." });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.headers["cache-control"]).toBe("no-store");
    const body = res.json();
    expect(Object.keys(body).sort()).toEqual(["id", "url"]);
    expect(typeof body.id).toBe("string");
    expect(body.url).toBe(commentUrl(group.id, root, body.id));

    const r = await row(body.id);
    expect(Number(r.author_id)).toBe(member.id);
    expect(Number(r.via_app_id)).toBe(vores.id);
    expect(Number(r.parent_id)).toBe(root);
    expect(r.hidden_at).toBeNull();

    const thread = await as(server, memberSession, { method: "GET", url: `/api/v1/posts/${root}/comments` });
    expect(thread.statusCode, thread.body).toBe(200);
    expect((thread.json().data as { id: number }[]).map((c) => String(c.id))).toContain(body.id);
  });

  it("a comment written via the app carries viaApp { name, postedAsApp: false } in the thread and the feed preview; the bot's carries postedAsApp: true; a plain one null", async () => {
    const root = await createPost({ groupId: group.id, authorId: member.id, bodyRaw: "Hvad lytter I til?" });
    const viaPerson = (await commentOn(root, { author: asMember(), body: "Miles Davis." })).json().id as string;
    const viaBot = (await commentOn(root, { author: { type: "app" }, body: "Husk afbud." })).json().id as string;
    const plain = await createPost({ groupId: group.id, authorId: member.id, bodyRaw: "Almindelig", parentId: root });

    const check = (list: { id: number | string; viaApp?: unknown }[]) => {
      const via = (id: string | number) => list.find((c) => String(c.id) === String(id))?.viaApp;
      expect(via(viaPerson)).toMatchObject({ name: "Vores DN", postedAsApp: false });
      expect(via(viaBot)).toMatchObject({ name: "Vores DN", postedAsApp: true });
      expect(via(plain)).toBeNull();
    };

    const thread = await as(server, memberSession, { method: "GET", url: `/api/v1/posts/${root}/comments` });
    expect(thread.statusCode, thread.body).toBe(200);
    check(thread.json().data);

    const feed = await as(server, memberSession, { method: "GET", url: `/api/v1/groups/${group.id}/posts` });
    expect(feed.statusCode, feed.body).toBe(200);
    const card = (feed.json().data as { id: number | string; comments: { id: number | string; viaApp?: unknown }[] }[]).find(
      (p) => String(p.id) === String(root),
    )!;
    check(card.comments);
  });

  it("comments as the app's bot", async () => {
    const root = await createPost({ groupId: group.id, authorId: member.id, bodyRaw: "Hvem kommer?" });
    const res = await commentOn(root, { author: { type: "app" }, body: "Husk at melde afbud i appen." });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json().url).toBe(commentUrl(group.id, root, res.json().id));
    const r = await row(res.json().id);
    expect(Number(r.author_id)).toBe(vores.botUserId);
    expect(Number(r.via_app_id)).toBe(vores.id);
    expect(Number(r.parent_id)).toBe(root);
  });

  it("refuses a member whose consent lacks posts, a non-member and a suspended member: 403 userNotEligible, nothing written", async () => {
    const noPosts = await createSignedInUser({ name: uniq("Uden posts") });
    await createMembership(noPosts.id, group.id);
    await consent(noPosts.id, vores.id, false, ["openid", "profile", "feed"]);
    const nonMember = await createSignedInUser({ name: uniq("Ikke medlem") });
    await consent(nonMember.id, vores.id);
    const suspended = await createSignedInUser({ name: uniq("Suspenderet") });
    await createMembership(suspended.id, group.id);
    await consent(suspended.id, vores.id);
    await admin`
      UPDATE memberships SET suspended_until = now() + interval '7 days', suspension_reason = 'Pause'
       WHERE user_id = ${suspended.id} AND group_id = ${group.id}`;

    const root = await createPost({ groupId: group.id, authorId: member.id, bodyRaw: "Åben tråd" });
    for (const person of [noPosts, nonMember, suspended]) {
      const res = await commentOn(root, { author: asMember(person), body: "Mit svar", externalId: uniq("nej") });
      expect(res.statusCode, `${person.email}: ${res.body}`).toBe(403);
      expect(res.json().error.code).toBe("userNotEligible");
    }
    expect(await commentCount(root)).toBe(0);
  });

  it("answers 404 for a post in a group the app is not installed in, a held post the person cannot read, and an event post", async () => {
    const notInstalled = await createGroup({ slug: uniq("ikke-installeret") });
    await createMembership(member.id, notInstalled.id);
    const elsewhere = await createPost({ groupId: notInstalled.id, authorId: member.id, bodyRaw: "Andetsteds" });

    const author = await createSignedInUser({ name: uniq("Forfatter") });
    await createMembership(author.id, group.id);
    const held = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Venter" });
    await admin`UPDATE posts SET hidden_at = now() WHERE id = ${held}`;

    const [event] = await admin<{ id: number }[]>`
      INSERT INTO events (author_id, title, starts_at)
      VALUES (${member.id}, 'Lyttemøde', now() + interval '2 days') RETURNING id`;
    await admin`INSERT INTO event_groups (event_id, group_id) VALUES (${event!.id}, ${group.id})`;
    const [eventPost] = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, author_id, body_raw, body_html, published_at)
      VALUES ('event', ${event!.id}, ${group.id}, ${member.id}, 'Hvem tager med?', '<p>Hvem tager med?</p>', now())
      RETURNING id`;

    for (const target of [elsewhere, held, Number(eventPost!.id), 999_999_999]) {
      for (const author of [asMember(), { type: "app" }]) {
        const res = await commentOn(target, { author, body: "Hej" });
        expect(res.statusCode, `${target} as ${author.type}: ${res.body}`).toBe(404);
        expect(res.json().error.code).toBe("notFound");
      }
      expect(await commentCount(target)).toBe(0);
    }
    // Consent comes before anything is read as the person: a sub that has not consented to `posts`
    // learns nothing about what they can read, so an unreadable thread is the same 403 as a readable one.
    const noPosts = await createSignedInUser({ name: uniq("Uden posts") });
    await createMembership(noPosts.id, group.id);
    await consent(noPosts.id, vores.id, false, ["openid", "profile", "feed"]);
    const neverConsented = await createSignedInUser({ name: uniq("Aldrig samtykke") });
    await createMembership(neverConsented.id, group.id);
    for (const person of [noPosts, neverConsented]) {
      const res = await commentOn(held, { author: asMember(person), body: "Hej" });
      expect(res.statusCode, res.body).toBe(403);
      expect(res.json().error.code).toBe("userNotEligible");
    }
    // …and with consent, "may not read it" is settled before "may not write here": a consenting
    // NON-member gets the held post's 404, not the 403 they get on a readable thread.
    const consentingStranger = await createSignedInUser({ name: uniq("Fremmed") });
    await consent(consentingStranger.id, vores.id);
    expect((await commentOn(held, { author: asMember(consentingStranger), body: "Hej" })).statusCode).toBe(404);
    expect((await commentOn("abc", { author: asMember(), body: "Hej" })).statusCode).toBe(404);
  });

  it("a non-consenting member and a non-consenting non-member of a private installed group get the byte-identical 403", async () => {
    const g = await installedGroup(vores, { privacyLevel: "private_group" });
    const root = await createPost({ groupId: g.id, authorId: vores.botUserId, bodyRaw: "Kun for medlemmer" });
    const insider = await createSignedInUser({ name: uniq("Medlem uden samtykke") });
    await createMembership(insider.id, g.id);
    const outsider = await createSignedInUser({ name: uniq("Udenforstående uden samtykke") });
    const answers = [];
    for (const person of [insider, outsider]) {
      const res = await commentOn(root, { author: asMember(person), body: "Hej" });
      expect(res.statusCode, res.body).toBe(403);
      // Byte for byte, but for the request's own id.
      answers.push(res.body.replace(/"requestId":"[^"]*"/, ""));
    }
    expect(answers[1]).toBe(answers[0]);
    expect(JSON.parse(answers[0]!).error.code).toBe("userNotEligible");
    expect(await commentCount(root)).toBe(0);
  });

  it("does not moderate the app's own comment; a member's app comment is held, flagged and announces nothing", async () => {
    const g = await installedGroup(vores);
    await admin`UPDATE groups SET moderation_mode = 'approval_mode' WHERE id = ${g.id}`;
    await createMembership(member.id, g.id);
    // Another app installed there with a webhook: the one that would hear `group.posted`.
    const listener = await createConnectedApp({ name: uniq("Lytter") });
    await setWebhookUrl(listener.id, "https://lytter.example.test/hook");
    await install(listener, g.id);
    const root = await createPost({ groupId: g.id, authorId: vores.botUserId, bodyRaw: "Skriv her" });
    const posted = () =>
      (queue.for(QUEUES.appWebhook) as unknown as { appId: number; event: { type: string; data: { postId: string } } }[])
        .filter((j) => j.appId === listener.id && j.event.type === "dk.theta.group.posted")
        .map((j) => j.event.data.postId);
    const flagsOn = (id: string) =>
      admin<{ status: string }[]>`SELECT status FROM moderation_flags WHERE post_id = ${Number(id)}`;

    const bot = await commentOn(root, { author: { type: "app" }, body: "Fra appen selv" });
    expect(bot.statusCode, bot.body).toBe(201);
    const [botRow] = await admin<{ hidden_at: Date | null; published_at: Date | null }[]>`
      SELECT hidden_at, published_at FROM posts WHERE id = ${Number(bot.json().id)}`;
    expect(botRow).toEqual({ hidden_at: null, published_at: expect.any(Date) });
    expect(await flagsOn(bot.json().id)).toEqual([]);
    expect(posted()).toContain(bot.json().id);

    const person = await commentOn(root, { author: asMember(), body: "Fra et medlem" });
    expect(person.statusCode, person.body).toBe(201);
    expect((await row(person.json().id)).hidden_at).not.toBeNull();
    expect(await flagsOn(person.json().id)).toEqual([{ status: "pending" }]);
    expect(posted()).not.toContain(person.json().id);
  });

  it("holds and flags a member's comment in an approval-mode group", async () => {
    const g = await installedGroup(vores);
    await admin`UPDATE groups SET moderation_mode = 'approval_mode' WHERE id = ${g.id}`;
    await createMembership(member.id, g.id);
    const root = await createPost({ groupId: g.id, authorId: vores.botUserId, bodyRaw: "Skriv her" });

    const res = await commentOn(root, { author: asMember(), body: "Til godkendelse" });
    expect(res.statusCode, res.body).toBe(201);
    expect((await row(res.json().id)).hidden_at).not.toBeNull();
    const flags = await admin<{ status: string; is_automatic: boolean }[]>`
      SELECT status, is_automatic FROM moderation_flags WHERE post_id = ${Number(res.json().id)}`;
    expect(flags).toEqual([{ status: "pending", is_automatic: true }]);
  });

  it("replies to a comment when :id is a comment", async () => {
    const root = await createPost({ groupId: group.id, authorId: member.id, bodyRaw: "Opslag" });
    const parent = await createPost({ groupId: group.id, authorId: member.id, bodyRaw: "Kommentar", parentId: root });
    const res = await commentOn(parent, { author: asMember(), body: "Svar på kommentaren" });
    expect(res.statusCode, res.body).toBe(201);
    expect(Number((await row(res.json().id)).parent_id)).toBe(parent);
    // The URL is the ROOT post's page, anchored at the reply.
    expect(res.json().url).toBe(commentUrl(group.id, root, res.json().id));
  });

  it("is idempotent on externalId, and keeps comment: apart from post: keys", async () => {
    const key = uniq("svar");
    const post = await appCall(server, token, "POST", "/posts", {
      group: String(group.id),
      author: { type: "app" },
      body: "Et opslag med samme nøgle",
      externalId: key,
    });
    expect(post.statusCode, post.body).toBe(201);

    const root = Number(post.json().id);
    const send = () => commentOn(root, { author: asMember(), body: "Kun én gang", externalId: key });
    const first = await send();
    expect(first.statusCode, first.body).toBe(201);
    expect(first.json().id).not.toBe(post.json().id);
    const again = await send();
    expect(again.statusCode, again.body).toBe(200);
    expect(again.json()).toEqual(first.json());
    expect(await commentCount(root)).toBe(1);

    // An outbox retry after the person revoked their consent, or the thread was held, still hears about
    // the comment that exists.
    const leaver = await createSignedInUser({ name: uniq("Trækker sig") });
    await createMembership(leaver.id, group.id);
    await consent(leaver.id, vores.id);
    const retryKey = uniq("forsoeg");
    const retry = () => commentOn(root, { author: asMember(leaver), body: "Inden jeg gik", externalId: retryKey });
    const made = await retry();
    expect(made.statusCode, made.body).toBe(201);
    await admin`UPDATE connected_app_consents SET revoked_at = now() WHERE user_id = ${leaver.id}`;
    const afterRevoke = await retry();
    expect(afterRevoke.statusCode, afterRevoke.body).toBe(200);
    expect(afterRevoke.json()).toEqual(made.json());
    // …and after the thread was held for review since.
    await admin`UPDATE posts SET hidden_at = now() WHERE id = ${root}`;
    const afterHide = await retry();
    expect(afterHide.statusCode, afterHide.body).toBe(200);
    expect(afterHide.json()).toEqual(made.json());
  });

  it("answers a repeat with the same url whichever author it names: the place is read as the app", async () => {
    const g = await installedGroup(vores, { privacyLevel: "private_group" });
    await createMembership(member.id, g.id);
    const root = await createPost({ groupId: g.id, authorId: vores.botUserId, bodyRaw: "Lukket tråd" });
    const key = uniq("lukket");
    const made = await commentOn(root, { author: asMember(), body: "Først", externalId: key });
    expect(made.statusCode, made.body).toBe(201);
    const outsider = await createSignedInUser({ name: uniq("Udenfor") });
    for (const author of [asMember(), asMember(outsider), { type: "app" }]) {
      const again = await commentOn(root, { author, body: "Igen", externalId: key });
      expect(again.statusCode, `${JSON.stringify(author)}: ${again.body}`).toBe(200);
      expect(again.json()).toEqual(made.json());
    }
  });

  it("refuses a [poll] block with 400 and an empty body with bodyEmpty", async () => {
    const root = await createPost({ groupId: group.id, authorId: member.id, bodyRaw: "Afstemning?" });
    const poll = await commentOn(root, {
      author: asMember(),
      body: 'Stem her\n[poll name="Hvornår"]\n* Ja\n* Nej\n[/poll]',
    });
    expect(poll.statusCode, poll.body).toBe(400);
    expect(poll.json().error.fields[0].path).toBe("body");

    const empty = await commentOn(root, { author: asMember(), body: "   " });
    expect(empty.statusCode, empty.body).toBe(422);
    expect(empty.json().error.code).toBe("bodyEmpty");
    expect(await commentCount(root)).toBe(0);
  });
});

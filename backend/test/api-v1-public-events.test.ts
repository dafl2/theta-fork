import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withData } from "../src/data/context.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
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
import { signIn } from "./groups-factories.ts";

/**
 * PUBLIC EVENTS AND OPEN SIGN-UP — OSO-785 (PR A, signed-in side)
 *
 * A private group's event made public opens BY ITS LINK to anybody — the page,
 * nothing inside it — while some hosting group allows public posts. It is
 * listed to nobody outside. With open sign-up a signed-in stranger may answer
 * it, optionally joining (or asking to join) the sign-up group, and an
 * attendee then reads and writes the discussion member or not.
 */

let app: FastifyInstance;
let host: SeededUser; // admin of `closed`
let member: SeededUser;
let stranger: SeededUser;
let attendee: SeededUser;
let closed: SeededGroup; // private
let open: SeededGroup; // public
const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const get = (url: string, user?: SeededUser | null) =>
  app.inject({ method: "GET", url, headers: { ...CLIENT, ...(user ? { cookie: cookies[user.id]! } : {}) } });

const send = (
  method: "POST" | "PUT" | "PATCH" | "DELETE",
  url: string,
  user: SeededUser,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    method,
    url,
    headers: { ...CLIENT, cookie: cookies[user.id]!, "idempotency-key": randomUUID() },
    ...(payload === undefined ? {} : { payload }),
  });

const ids = async (url: string, user?: SeededUser | null) =>
  ((await get(url, user)).json().data as { id: number }[]).map((e) => e.id);

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  host = await createUser({ name: "Vært" });
  member = await createUser({ name: "Medlem" });
  stranger = await createUser({ name: "Fremmed" });
  attendee = await createUser({ name: "Deltager" });
  closed = await createGroup({ privacyLevel: "private_group", slug: uniq("lukket") });
  open = await createGroup({ privacyLevel: "public_group", slug: uniq("aaben") });
  await createMembership(host.id, closed.id, { role: "admin" });
  await createMembership(member.id, closed.id, {});
  await createMembership(host.id, open.id, { role: "admin" });
  for (const u of [host, member, stranger, attendee]) cookies[u.id] = await signIn(u.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

/** A public event in the private group, created as the app creates one. */
async function publicEvent(extra: Record<string, unknown> = {}, groupIds = [closed.id]): Promise<number> {
  const res = await send("POST", "/api/v1/events", host, {
    title: uniq("offentlig"),
    startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    groupIds,
    isPublic: true,
    ...extra,
  });
  expect(res.statusCode).toBe(201);
  return res.json().data.id as number;
}

async function memberPost(eventId: number): Promise<number> {
  const res = await send("POST", `/api/v1/events/${eventId}/posts`, member, { bodyMarkdown: "Kun for os" });
  expect(res.statusCode).toBe(201);
  return res.json().data.id as number;
}

describe("a private group's public event", () => {
  it("opens by its id to anonymous and to a stranger — the page, not the inside", async () => {
    const id = await publicEvent();
    await send("PUT", `/api/v1/events/${id}/rsvp`, member, { status: "going" });

    for (const viewer of [null, stranger]) {
      const res = await get(`/api/v1/events/${id}`, viewer);
      expect(res.statusCode).toBe(200);
      const event = res.json().data;
      expect(event.isPublic).toBe(true);
      expect(event.isPrivate).toBe(false);
      expect(event.isPubliclyVisible).toBe(true);
      expect(event.groups.map((g: { id: number }) => g.id)).toEqual([closed.id]);
      // A count is not a person.
      expect(event.rsvpSummary.goingCount).toBe(1);
      expect(event.goingAvatars).toEqual([]);
      expect(event.can).toMatchObject({ readDiscussion: false, rsvp: false, comment: false });
    }
    expect((await get(`/api/v1/events/${id}`, member)).json().data.can.readDiscussion).toBe(true);
  });

  it("is listed to nobody it is only public to", async () => {
    const term = uniq("soegbar");
    const id = await publicEvent({ title: term });
    const hits = async (viewer: SeededUser | null) =>
      ((await get(`/api/v1/search?q=${term}`, viewer)).json().data as { resultType: string; id: number }[])
        .filter((h) => h.resultType === "event")
        .map((h) => h.id);
    for (const viewer of [null, stranger]) {
      expect(await ids("/api/v1/events?limit=100", viewer)).not.toContain(id);
      expect(await hits(viewer)).not.toContain(id);
    }
    expect(await hits(member)).toContain(id);
    expect(await ids("/api/v1/events?limit=100&attending=me", stranger)).not.toContain(id);
    expect(await ids(`/api/v1/events?limit=100&group=${closed.id}`, member)).toContain(id);
  });

  it("keeps its discussion, comments and attendees from anonymous and a stranger — through RLS too", async () => {
    const id = await publicEvent();
    const postId = await memberPost(id);
    await send("POST", `/api/v1/posts/${postId}/comments`, member, { bodyMarkdown: "Også for os" });

    for (const viewer of [null, stranger]) {
      expect((await get(`/api/v1/events/${id}/posts`, viewer)).statusCode).toBe(404);
      expect((await get(`/api/v1/events/${id}/posts/${postId}`, viewer)).statusCode).toBe(404);
      expect((await get(`/api/v1/posts/${postId}`, viewer)).statusCode).toBe(404);
      expect((await get(`/api/v1/posts/${postId}/comments`, viewer)).statusCode).toBe(404);
    }
    expect((await get(`/api/v1/events/${id}/rsvps`, stranger)).statusCode).toBe(404);
    expect((await get(`/api/v1/events/${id}/rsvps`)).statusCode).toBe(401);
    expect((await send("POST", `/api/v1/events/${id}/posts`, stranger, { bodyMarkdown: "Hej" })).statusCode).toBe(403);

    for (const viewerId of [null, stranger.id]) {
      const read = await withData({ id: viewerId, isStaff: false }, async (ctx) => ({
        events: [...(await ctx.tx.execute<{ id: string }>(sql`SELECT id FROM events WHERE id = ${id}`))],
        posts: [...(await ctx.tx.execute(sql`SELECT id FROM posts WHERE container_type = 'event' AND container_id = ${id}`))],
      }));
      expect(read.events.map((r) => Number(r.id))).toEqual([id]);
      expect(read.posts).toEqual([]);
    }
  });

  it("closes again when every hosting group turns public posts off, when deleted, and when made private", async () => {
    const killed = await publicEvent();
    await admin`UPDATE groups SET allow_public_posts = false WHERE id = ${closed.id}`;
    try {
      expect((await get(`/api/v1/events/${killed}`)).statusCode).toBe(404);
      expect((await get(`/api/v1/events/${killed}`, stranger)).statusCode).toBe(404);
      expect((await get(`/api/v1/events/${killed}`, member)).json().data.isPubliclyVisible).toBe(false);
    } finally {
      await admin`UPDATE groups SET allow_public_posts = true WHERE id = ${closed.id}`;
    }

    const deleted = await publicEvent();
    expect((await send("DELETE", `/api/v1/events/${deleted}`, host)).statusCode).toBe(204);
    expect((await get(`/api/v1/events/${deleted}`)).statusCode).toBe(404);

    const made = await publicEvent();
    const patched = await send("PATCH", `/api/v1/events/${made}`, host, { isPrivate: true });
    expect(patched.statusCode).toBe(200);
    expect(patched.json().data).toMatchObject({ isPrivate: true, isPublic: false });
    expect((await get(`/api/v1/events/${made}`)).statusCode).toBe(404);
    expect((await get(`/api/v1/events/${made}`, stranger)).statusCode).toBe(404);
  });

  it("stays shut where it is not public: is_public on a private row opens nothing", async () => {
    const id = await publicEvent();
    await admin`UPDATE events SET is_private = true WHERE id = ${id}`;
    expect((await get(`/api/v1/events/${id}`)).statusCode).toBe(404);
  });
});

describe("open sign-up", () => {
  it("is refused on an event that is not public, and on a group that does not host it", async () => {
    const fields = async (res: Awaited<ReturnType<typeof send>>) => {
      expect(res.statusCode).toBe(422);
      return res.json().error.fields.map((f: { path: string }) => f.path);
    };
    const notPublic = await send("POST", "/api/v1/events", host, {
      title: uniq("lukket"),
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      groupIds: [closed.id],
      openSignup: true,
    });
    expect(await fields(notPublic)).toEqual(["openSignup"]);

    const id = await publicEvent();
    expect(await fields(await send("PATCH", `/api/v1/events/${id}`, host, { openSignup: true, signupGroupId: open.id }))).toEqual(["signupGroupId"]);
    expect(await fields(await send("PATCH", `/api/v1/events/${id}`, host, { signupGroupId: closed.id }))).toEqual(["signupGroupId"]);
    expect(await fields(await send("PATCH", `/api/v1/events/${id}`, host, { isPublic: true, isPrivate: true }))).toEqual(["isPublic"]);
    // Only an editor sets it.
    expect((await send("PATCH", `/api/v1/events/${id}`, member, { openSignup: true })).statusCode).toBe(403);
  });

  it("is cleared, with its group, when the event stops being public", async () => {
    const id = await publicEvent({ openSignup: true, signupGroupId: closed.id });
    const res = await send("PATCH", `/api/v1/events/${id}`, host, { isPublic: false });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ isPublic: false, openSignup: false, signupGroup: null });
  });

  it("lets a signed-in stranger sign up and ask to join; the attendee then reads and writes the discussion", async () => {
    const id = await publicEvent({ openSignup: true, signupGroupId: closed.id });
    const postId = await memberPost(id);

    const before = (await get(`/api/v1/events/${id}`, attendee)).json().data;
    expect(before.can).toMatchObject({ rsvp: true, rsvpGoing: true, readDiscussion: false, comment: false });
    expect(before.signupGroup).toMatchObject({ id: closed.id, joinsAsRequest: true, viewerStatus: null });

    const rsvp = await send("PUT", `/api/v1/events/${id}/rsvp`, attendee, { status: "going", joinGroup: true });
    expect(rsvp.statusCode).toBe(200);
    const rows = await admin<{ status: string; via_event_id: string | null }[]>`
      SELECT status, via_event_id FROM memberships WHERE user_id = ${attendee.id} AND group_id = ${closed.id}`;
    expect(rows.map((r) => ({ status: r.status, via: Number(r.via_event_id) }))).toEqual([{ status: "pending", via: id }]);

    // The admins' request list says where the request came from.
    const queue = await get(`/api/v1/groups/${closed.id}/members?status=pending`, host);
    const request = queue.json().data.find((m: { user: { id: number } }) => m.user.id === attendee.id);
    expect(request.viaEvent).toMatchObject({ id });

    const after = (await get(`/api/v1/events/${id}`, attendee)).json().data;
    expect(after.can).toMatchObject({ readDiscussion: true, comment: true, commentWithAttachment: false });
    expect(after.signupGroup.viewerStatus).toBe("pending");
    expect(await ids("/api/v1/events?limit=100&attending=me", attendee)).toContain(id);

    const posts = await get(`/api/v1/events/${id}/posts`, attendee);
    expect(posts.statusCode).toBe(200);
    expect(posts.json().data.map((p: { id: number }) => p.id)).toContain(postId);
    expect((await get(`/api/v1/posts/${postId}`, attendee)).statusCode).toBe(200);
    expect((await send("POST", `/api/v1/posts/${postId}/comments`, attendee, { bodyMarkdown: "Jeg kommer" })).statusCode).toBe(201);
    expect((await send("POST", `/api/v1/events/${id}/posts`, attendee, { bodyMarkdown: "Glæder mig" })).statusCode).toBe(201);
    expect((await get(`/api/v1/events/${id}/rsvps`, attendee)).statusCode).toBe(200);
    // The database agrees: `posts_all` admits the attendee to the discussion.
    const rlsPosts = await withData({ id: attendee.id, isStaff: false }, (ctx) =>
      ctx.tx.execute<{ id: string }>(sql`SELECT id FROM posts WHERE id = ${postId}`),
    );
    expect([...rlsPosts].map((r) => Number(r.id))).toEqual([postId]);

    // Withdrawn: the inside goes, the page stays (it is public).
    await send("PUT", `/api/v1/events/${id}/rsvp`, attendee, { status: "not_going" });
    expect((await get(`/api/v1/events/${id}/posts`, attendee)).statusCode).toBe(404);
    expect((await get(`/api/v1/events/${id}`, attendee)).json().data.can.readDiscussion).toBe(false);
  });

  it("keeps an attendee's access after open sign-up is turned off", async () => {
    const id = await publicEvent({ openSignup: true });
    await send("PUT", `/api/v1/events/${id}/rsvp`, attendee, { status: "interested" });
    await send("PATCH", `/api/v1/events/${id}`, host, { openSignup: false });
    expect((await get(`/api/v1/events/${id}/posts`, attendee)).statusCode).toBe(200);
    expect((await send("PUT", `/api/v1/events/${id}/rsvp`, stranger, { status: "going" })).statusCode).toBe(403);
  });

  it("joins an open public group outright, and leaves a member alone", async () => {
    const id = await publicEvent({ openSignup: true, signupGroupId: open.id }, [closed.id, open.id]);
    const joiner = await createUser({ name: "Ny" });
    cookies[joiner.id] = await signIn(joiner.id);
    expect((await send("PUT", `/api/v1/events/${id}/rsvp`, joiner, { status: "going", joinGroup: true })).statusCode).toBe(200);
    const rows = await admin<{ status: string }[]>`
      SELECT status FROM memberships WHERE user_id = ${joiner.id} AND group_id = ${open.id}`;
    expect(rows.map((r) => r.status)).toEqual(["active"]);

    // Without the box ticked, nothing is joined.
    const quiet = await createUser({ name: "Stille" });
    cookies[quiet.id] = await signIn(quiet.id);
    await send("PUT", `/api/v1/events/${id}/rsvp`, quiet, { status: "going" });
    expect(await admin`SELECT 1 FROM memberships WHERE user_id = ${quiet.id}`).toHaveLength(0);
  });

  it("tells an attendee about the discussion exactly as it tells a member", async () => {
    const id = await publicEvent({ openSignup: true });
    await send("PUT", `/api/v1/events/${id}/rsvp`, attendee, { status: "going" });
    const postId = await memberPost(id);
    const coMember = await createUser({ name: "Medkommentator" });
    cookies[coMember.id] = await signIn(coMember.id);
    await createMembership(coMember.id, closed.id, {});

    await send("POST", `/api/v1/posts/${postId}/comments`, attendee, { bodyMarkdown: "Første" });
    await send("POST", `/api/v1/posts/${postId}/comments`, coMember, { bodyMarkdown: "Anden" });

    // The next top-level comment reaches both earlier commenters, or neither.
    const told = async (userId: number) =>
      (await admin<{ n: number }[]>`
        SELECT count(*)::int AS n FROM notifications
         WHERE user_id = ${userId} AND notification_type = ${NOTIFICATION_TYPES.coComment}`)[0]!.n;
    const before = { member: await told(coMember.id), attendee: await told(attendee.id) };
    await send("POST", `/api/v1/posts/${postId}/comments`, host, { bodyMarkdown: "Tredje" });
    const memberDelta = (await told(coMember.id)) - before.member;
    expect(memberDelta).toBe(1);
    expect((await told(attendee.id)) - before.attendee).toBe(memberDelta);
  });
});

describe("what an RSVP does NOT open", () => {
  /**
   * Review round 1, measured: the attendee arm asked only `NOT is_private`, so
   * on any members-only event of a private group a member who answered and was
   * then banned kept the page, the discussion (and could write into the group
   * that banned them), the attendee sheet and "Mine begivenheder". An RSVP
   * opens a PUBLIC event only.
   */
  it("gives a banned member's leftover RSVP on a members-only event nothing", async () => {
    const banned = await createUser({ name: "Udelukket" });
    cookies[banned.id] = await signIn(banned.id);
    await createMembership(banned.id, closed.id, {});
    const res = await send("POST", "/api/v1/events", host, {
      title: uniq("medlemmer"),
      startsAt: new Date(Date.now() + 86_400_000).toISOString(),
      groupIds: [closed.id],
    });
    const id = res.json().data.id as number;
    expect(res.json().data).toMatchObject({ isPrivate: false, isPublic: false });
    expect((await send("PUT", `/api/v1/events/${id}/rsvp`, banned, { status: "going" })).statusCode).toBe(200);
    const postId = await memberPost(id);

    await admin`UPDATE memberships SET status = 'banned' WHERE user_id = ${banned.id} AND group_id = ${closed.id}`;

    expect((await get(`/api/v1/events/${id}`, banned)).statusCode).toBe(404);
    expect((await get(`/api/v1/events/${id}/posts`, banned)).statusCode).toBe(404);
    expect((await get(`/api/v1/posts/${postId}`, banned)).statusCode).toBe(404);
    expect((await get(`/api/v1/events/${id}/rsvps`, banned)).statusCode).toBe(404);
    expect((await send("POST", `/api/v1/events/${id}/posts`, banned, { bodyMarkdown: "Stadig her" })).statusCode).toBe(404);
    expect((await send("POST", `/api/v1/posts/${postId}/comments`, banned, { bodyMarkdown: "Hej" })).statusCode).toBe(404);
    expect(await ids("/api/v1/events?limit=100&attending=me", banned)).not.toContain(id);
    const rls = await withData({ id: banned.id, isStaff: false }, async (ctx) => ({
      events: [...(await ctx.tx.execute(sql`SELECT id FROM events WHERE id = ${id}`))],
      posts: [...(await ctx.tx.execute(sql`SELECT id FROM posts WHERE id = ${postId}`))],
    }));
    expect(rls).toEqual({ events: [], posts: [] });
  });

  it("goes with the event's publicity: the kill switch closes the discussion to attendees", async () => {
    const id = await publicEvent({ openSignup: true });
    await send("PUT", `/api/v1/events/${id}/rsvp`, attendee, { status: "going" });
    expect((await get(`/api/v1/events/${id}/posts`, attendee)).statusCode).toBe(200);
    await admin`UPDATE groups SET allow_public_posts = false WHERE id = ${closed.id}`;
    try {
      expect((await get(`/api/v1/events/${id}`, attendee)).statusCode).toBe(404);
      expect((await get(`/api/v1/events/${id}/posts`, attendee)).statusCode).toBe(404);
    } finally {
      await admin`UPDATE groups SET allow_public_posts = true WHERE id = ${closed.id}`;
    }
  });
});

describe("open sign-up and the kill switch", () => {
  it("stops strangers signing up at once, and a title edit does not wipe the setting", async () => {
    const id = await publicEvent({ openSignup: true, signupGroupId: open.id }, [open.id]);
    await admin`UPDATE groups SET allow_public_posts = false WHERE id = ${open.id}`;
    try {
      // A public group's event is still the world's to see — but not to join by.
      const seen = (await get(`/api/v1/events/${id}`, stranger)).json().data;
      expect(seen).toMatchObject({ openSignup: false, signupGroup: null });
      expect(seen.can.rsvp).toBe(false);
      expect((await send("PUT", `/api/v1/events/${id}/rsvp`, stranger, { status: "going" })).statusCode).toBe(403);
      expect((await send("PATCH", `/api/v1/events/${id}`, host, { title: "Ny titel" })).statusCode).toBe(200);
    } finally {
      await admin`UPDATE groups SET allow_public_posts = true WHERE id = ${open.id}`;
    }
    const back = (await get(`/api/v1/events/${id}`, stranger)).json().data;
    expect(back).toMatchObject({ openSignup: true, signupGroup: { id: open.id, offerJoin: true } });
  });

  it("does not ask a member of another hosting group to join the sign-up group", async () => {
    const id = await publicEvent({ openSignup: true, signupGroupId: open.id }, [closed.id, open.id]);
    expect((await get(`/api/v1/events/${id}`, member)).json().data.signupGroup.offerJoin).toBe(false);
    await send("PUT", `/api/v1/events/${id}/rsvp`, member, { status: "going", joinGroup: true });
    expect(await admin`SELECT 1 FROM memberships WHERE user_id = ${member.id} AND group_id = ${open.id}`).toHaveLength(0);
  });
});

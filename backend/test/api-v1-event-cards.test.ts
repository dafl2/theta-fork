import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { withData } from "../src/data/context.ts";
import { notificationsRepo } from "../src/data/index.ts";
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
import { seedEvent } from "./events-fixtures.ts";

/**
 * AN EVENT'S CARD IN THE FEEDS — OSO-1209
 *
 * Creating an event writes one post per eligible host group carrying
 * `posts.event_id`; the feeds serve it with `PostCard.event`. What this file
 * pins:
 *
 *  1. one card per host group's feed, ONE in the home feed;
 *  2. the eligibility rule is the visibility rule: a members-only event gets no
 *     card in an open group, so nobody the event is hidden from reads one;
 *  3. no notification beyond the event's own;
 *  4. the card follows edits in place (same post, same createdAt), a group
 *     taken off, and the event's deletion; an event from before the feature
 *     does not grow a card when edited;
 *  5. `can` is all false, and every post verb refuses it (D11);
 *  6. an RSVP moves the feeds' `?ifChanged=` tokens.
 */

let app: FastifyInstance;
let creator: SeededUser;
let member: SeededUser;
let stranger: SeededUser;
/** An admin of `openG` only: may edit an event shared in both groups, cannot read `closedG`. */
let openAdmin: SeededUser;
let openG: SeededGroup;
let closedG: SeededGroup;
const cookies: Record<string, string> = {};

const CLIENT = { "x-theta-client": "theta-test/1.0" };

const get = (url: string, user?: SeededUser) =>
  app.inject({
    method: "GET",
    url,
    ...(user ? { headers: { cookie: cookies[user.id]! } } : {}),
  });

const send = (
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  user: SeededUser,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    method,
    url,
    headers: { ...CLIENT, cookie: cookies[user.id]!, "idempotency-key": randomUUID() },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

interface Card {
  id: number;
  createdAt: string;
  bodyHtml: string;
  group: { id: number };
  can: Record<string, boolean>;
  event?: { id: number; title: string; myRsvp: string | null; can: { rsvp: boolean } };
}

async function createEvent(body: Record<string, unknown>): Promise<number> {
  const res = await send("POST", "/api/v1/events", creator, {
    startsAt: "2031-09-01T17:00:00Z",
    ...body,
  });
  expect(res.statusCode).toBe(201);
  return res.json().data.id as number;
}

/** This event's cards on a group's page — by row id too, so a card served without `event` still counts. */
const groupCards = async (g: SeededGroup, eventId: number, user?: SeededUser) => {
  const ids = new Set((await cardRows(eventId)).map((r) => r.id));
  const res = await get(`/api/v1/groups/${g.slug}/posts`, user);
  expect(res.statusCode).toBe(200);
  return (res.json().data as Card[]).filter((p) => p.event?.id === eventId || ids.has(p.id));
};

const homeCards = async (eventId: number, user: SeededUser) => {
  const res = await get("/api/v1/feed?limit=50", user);
  expect(res.statusCode).toBe(200);
  return (res.json().data as { post: Card }[])
    .map((e) => e.post)
    .filter((p) => p.event?.id === eventId);
};

async function cardRows(eventId: number) {
  const rows = await admin<{ id: number; group_id: number; deleted_at: Date | null }[]>`
    SELECT id, group_id, deleted_at FROM posts WHERE event_id = ${eventId} ORDER BY id`;
  return rows.map((r) => ({ id: Number(r.id), groupId: Number(r.group_id), deleted: r.deleted_at != null }));
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  creator = await createUser({ name: "Arrangoer" });
  member = await createUser({ name: "Medlem" });
  stranger = await createUser({ name: "Fremmed" });
  openAdmin = await createUser({ name: "Aaben admin" });
  openG = await createGroup({ privacyLevel: "public_group", slug: uniq("aaben") });
  closedG = await createGroup({ privacyLevel: "private_group", slug: uniq("privat") });
  for (const user of [creator, member]) {
    await createMembership(user.id, openG.id);
    await createMembership(user.id, closedG.id);
  }
  await createMembership(openAdmin.id, openG.id, { role: "admin" });
  for (const user of [creator, member, stranger, openAdmin]) cookies[user.id] = await signIn(user.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("an event's card in the feeds (OSO-1209)", () => {
  it("is one card in each host group's feed and one in the home feed", async () => {
    const eventId = await createEvent({ title: "Fællesspisning", groupIds: [openG.id, closedG.id] });

    const rows = await cardRows(eventId);
    expect(rows.map((r) => r.groupId).sort()).toEqual([openG.id, closedG.id].sort());

    for (const g of [openG, closedG]) {
      const [card, ...more] = await groupCards(g, eventId, member);
      expect(more).toHaveLength(0);
      expect(card!.event).toMatchObject({ id: eventId, title: "Fællesspisning", myRsvp: null, can: { rsvp: true } });
      expect(Object.values(card!.can).every((v) => v === false)).toBe(true);
      // The fallback an app without the card reads: the name, and a link to it.
      expect(card!.bodyHtml).toContain("Fællesspisning");
      expect(card!.bodyHtml).toContain(`/begivenheder/${eventId}`);
    }

    // Once on the home feed, though the member is in both groups.
    expect(await homeCards(eventId, member)).toHaveLength(1);
    expect(await homeCards(eventId, creator)).toHaveLength(1);
  });

  it("notifies nobody beyond the event's own notification", async () => {
    const eventId = await createEvent({ title: uniq("stille"), groupIds: [openG.id] });
    const ids = (await cardRows(eventId)).map((r) => r.id);
    const notes = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications WHERE post_id IN ${admin(ids)}`;
    expect(notes[0]!.n).toBe(0);
  });

  it("gives a members-only event no card in an open group, and none to a stranger", async () => {
    const eventId = await createEvent({ title: uniq("lukket"), groupIds: [openG.id, closedG.id], isPrivate: true });

    expect((await cardRows(eventId)).map((r) => r.groupId)).toEqual([closedG.id]);
    expect(await groupCards(openG, eventId)).toHaveLength(0);
    expect(await groupCards(openG, eventId, stranger)).toHaveLength(0);
    expect(await groupCards(closedG, eventId, member)).toHaveLength(1);
    expect(await homeCards(eventId, member)).toHaveLength(1);
  });

  it("shows an open group's card to anyone, without the RSVP buttons", async () => {
    const eventId = await createEvent({ title: uniq("aaben"), groupIds: [openG.id] });
    const [card] = await groupCards(openG, eventId);
    expect(card!.event!.can.rsvp).toBe(false);
  });

  it("follows edits in place, a group taken off, and the event's deletion", async () => {
    const eventId = await createEvent({ title: "Før", groupIds: [openG.id, closedG.id] });
    const [before] = await groupCards(closedG, eventId, member);

    expect((await send("PATCH", `/api/v1/events/${eventId}`, creator, { title: "Efter" })).statusCode).toBe(200);
    const [after] = await groupCards(closedG, eventId, member);
    expect(after!.id).toBe(before!.id);
    expect(after!.createdAt).toBe(before!.createdAt);
    expect(after!.event!.title).toBe("Efter");
    expect(after!.bodyHtml).toContain("Efter");

    expect(
      (await send("PATCH", `/api/v1/events/${eventId}`, creator, { groupIds: [openG.id] })).statusCode,
    ).toBe(200);
    expect(await groupCards(closedG, eventId, member)).toHaveLength(0);
    expect(await groupCards(openG, eventId, member)).toHaveLength(1);

    expect((await send("DELETE", `/api/v1/events/${eventId}`, creator)).statusCode).toBe(204);
    expect(await groupCards(openG, eventId, member)).toHaveLength(0);
    expect(await homeCards(eventId, member)).toHaveLength(0);
    expect((await cardRows(eventId)).every((r) => r.deleted)).toBe(true);
  });

  it("does not give an event from before the feature a card when it is edited", async () => {
    const old = await seedEvent({ authorId: creator.id, groupIds: [openG.id] });
    expect((await send("PATCH", `/api/v1/events/${old.id}`, creator, { title: uniq("gammel") })).statusCode).toBe(200);
    expect(await cardRows(old.id)).toHaveLength(0);
  });

  it("refuses every post verb on the card, as its `can` says", async () => {
    const eventId = await createEvent({ title: uniq("laast"), groupIds: [openG.id] });
    const id = (await cardRows(eventId))[0]!.id;
    const refusals = await Promise.all([
      send("POST", `/api/v1/posts/${id}/comments`, member, { bodyMarkdown: "Hej" }),
      send("PUT", `/api/v1/posts/${id}/reaction`, member, { emoji: "👍" }),
      send("PATCH", `/api/v1/posts/${id}`, creator, { bodyMarkdown: "Ny tekst" }),
      send("DELETE", `/api/v1/posts/${id}`, creator),
    ]);
    for (const res of refusals) expect(res.statusCode).toBe(403);
  });

  it("moves the group and home feeds' ?ifChanged= tokens on an RSVP", async () => {
    const eventId = await createEvent({ title: uniq("svar"), groupIds: [closedG.id] });
    const groupUrl = `/api/v1/groups/${closedG.slug}/posts`;
    const groupState = (await get(groupUrl, member)).json().meta.state as string;
    const homeState = (await get("/api/v1/feed", member)).json().meta.state as string;

    // Unchanged until somebody answers…
    expect((await get(`${groupUrl}?ifChanged=${encodeURIComponent(groupState)}`, member)).json().meta.unchanged).toBe(true);

    expect((await send("PUT", `/api/v1/events/${eventId}/rsvp`, member, { status: "going" })).statusCode).toBe(200);

    const group = (await get(`${groupUrl}?ifChanged=${encodeURIComponent(groupState)}`, member)).json();
    expect(group.meta.unchanged).toBeUndefined();
    expect((group.data as Card[]).find((p) => p.event?.id === eventId)!.event!.myRsvp).toBe("going");
    const home = (await get(`/api/v1/feed?ifChanged=${encodeURIComponent(homeState)}`, member)).json();
    expect(home.meta.unchanged).toBeUndefined();
  });

  it("lets an editor who cannot read every host group edit and delete, and moves every card", async () => {
    const eventId = await createEvent({ title: "Fra start", groupIds: [openG.id, closedG.id] });

    const patch = await send("PATCH", `/api/v1/events/${eventId}`, openAdmin, { title: "Rettet" });
    expect(patch.statusCode).toBe(200);
    const [closedCard] = await groupCards(closedG, eventId, member);
    expect(closedCard!.bodyHtml).toContain("Rettet");
    expect((await cardRows(eventId)).filter((r) => !r.deleted)).toHaveLength(2);

    expect((await send("DELETE", `/api/v1/events/${eventId}`, openAdmin)).statusCode).toBe(204);
    expect((await cardRows(eventId)).every((r) => r.deleted)).toBe(true);
  });

  it("retires a members-only event's card when its group is made open", async () => {
    const g = await createGroup({ privacyLevel: "private_group", slug: uniq("bliver-aaben") });
    await createMembership(creator.id, g.id, { role: "admin" });
    const eventId = await createEvent({ title: uniq("kun-medlemmer"), groupIds: [g.id], isPrivate: true });
    const [card] = await cardRows(eventId);
    expect(card).toBeDefined();

    expect((await send("PATCH", `/api/v1/groups/${g.slug}`, creator, { privacyLevel: "public_group" })).statusCode).toBe(200);
    expect(await groupCards(g, eventId)).toHaveLength(0);
    expect((await get(`/api/v1/posts/${card!.id}`)).statusCode).toBe(404);
  });

  it("gives a members-only event a card in a Skjult group, whose posts are members-only", async () => {
    const skjult = await createGroup({ privacyLevel: "secret_group", slug: uniq("skjult") });
    await createMembership(creator.id, skjult.id);
    const eventId = await createEvent({ title: uniq("skjult"), groupIds: [skjult.id], isPrivate: true });
    expect((await cardRows(eventId)).map((r) => r.groupId)).toEqual([skjult.id]);
  });

  it("leaves the cards out of the email digest", async () => {
    const since = new Date(Date.now() - 60_000);
    const eventId = await createEvent({ title: uniq("digest"), groupIds: [closedG.id] });
    const ids = new Set((await cardRows(eventId)).map((r) => r.id));
    const rows = await withData({ id: member.id, isStaff: false }, (ctx) =>
      notificationsRepo.digestPostsFor(ctx, { since, limit: 50, excludedGroupIds: [] }),
    );
    expect(rows.some((r) => ids.has(Number(r.id)))).toBe(false);
  });

  it("still answers the card's read routes", async () => {
    const eventId = await createEvent({ title: uniq("laes"), groupIds: [openG.id] });
    const id = (await cardRows(eventId))[0]!.id;
    expect((await get(`/api/v1/posts/${id}/reactions`, member)).statusCode).toBe(200);
    expect((await get(`/api/v1/posts/${id}/participants`, member)).statusCode).toBe(200);
  });
});

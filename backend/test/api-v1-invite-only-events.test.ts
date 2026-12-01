import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAuthRateLimits } from "../src/auth/rate-limit.ts";
import { withData } from "../src/data/context.ts";
import { requestAttendance } from "../src/modules/events/attendance.ts";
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
import { installMailOutbox, restoreMailOutbox, type MailOutbox } from "./mail-helpers.ts";

/**
 * INVITE-ONLY EVENTS ("Efter invitation") —
 * theta-internal/plans/superpowers/specs/2026-10-30-invite-only-events.md
 *
 *  1. THE LISTED ARM: an active account on the list opens a private event it
 *     could not otherwise see — through the route AND through RLS — and an
 *     unverified one, or a list on an event no longer invite-only, opens
 *     nothing.
 *  2. THE RSVP REFUSAL, the request's life (create, withdraw, declined is
 *     final), and that a request is never an RSVP: not in the counts, not in
 *     `myRsvp`, not on the attendee sheet.
 *  3. THE EDITORS: decisions (bulk, capacity all-or-nothing, decline as
 *     removal), the list (replace, normalise, 422, auto-approve within
 *     capacity), switching the setting off, and who sees the attendees.
 *  4. THE SIGNED-OUT SIGN-UP: the redeem lands `going` for a listed address
 *     and as a request for any other.
 */

const CLIENT = { "x-theta-client": "theta-test/1.0" };
const TOKEN = /\/tilmelding\/(k[0-9]+\.[a-f0-9]+)/;

let app: FastifyInstance;
let outbox: MailOutbox;
let host: SeededUser;
let member: SeededUser;
let member2: SeededUser;
let member3: SeededUser;
let guest: SeededUser;
let unverified: SeededUser;
let stranger: SeededUser;
let group: SeededGroup;

const cookies: Record<string, string> = {};

const send = (
  method: "POST" | "PATCH" | "PUT" | "DELETE",
  url: string,
  user: SeededUser | null,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    method,
    url,
    headers: {
      ...CLIENT,
      ...(user ? { cookie: cookies[user.id]! } : {}),
      "idempotency-key": randomUUID(),
    },
    ...(payload === undefined ? {} : { payload }),
  });

const get = (url: string, user: SeededUser | null) =>
  app.inject({ method: "GET", url, headers: user ? { cookie: cookies[user.id]! } : {} });

const read = async (eventId: number, user: SeededUser | null) => get(`/api/v1/events/${eventId}`, user);

async function inviteOnlyEvent(extra: Record<string, unknown> = {}): Promise<number> {
  const res = await send("POST", "/api/v1/events", host, {
    title: uniq("efter-invitation"),
    startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
    groupIds: [group.id],
    inviteOnly: true,
    ...extra,
  });
  expect(res.statusCode).toBe(201);
  expect(res.json().data.inviteOnly).toBe(extra.inviteOnly ?? true);
  return res.json().data.id as number;
}

const statusOf = async (eventId: number, userId: number) =>
  (await admin<{ status: string }[]>`
    SELECT status::text AS status FROM event_rsvps WHERE event_id = ${eventId} AND user_id = ${userId}`)[0]
    ?.status ?? null;

const request = (eventId: number, user: SeededUser, payload: Record<string, unknown> = {}) =>
  send("PUT", `/api/v1/events/${eventId}/attendance-request`, user, payload);

const decide = (eventId: number, payload: Record<string, unknown>) =>
  send("POST", `/api/v1/events/${eventId}/attendance-requests/decisions`, host, payload);

const invite = (eventId: number, emails: string[]) =>
  send("PUT", `/api/v1/events/${eventId}/invitees`, host, { emails });

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  outbox = installMailOutbox();
  host = await createUser({ name: "Vaert" });
  member = await createUser({ name: "Medlem En" });
  member2 = await createUser({ name: "Medlem To" });
  member3 = await createUser({ name: "Medlem Tre" });
  guest = await createUser({ name: "Gaest", email: `${uniq("gaest")}@Example.TEST` });
  unverified = await createUser({ name: "Ubekraeftet", active: false });
  stranger = await createUser({ name: "Fremmed" });
  group = await createGroup({ privacyLevel: "private_group", slug: uniq("lukket") });
  await createMembership(host.id, group.id, { role: "admin" });
  for (const m of [member, member2, member3]) await createMembership(m.id, group.id);
  for (const u of [host, member, member2, member3, guest, unverified, stranger]) {
    cookies[u.id] = await signIn(u.id);
  }
});

afterAll(async () => {
  restoreMailOutbox();
  await app?.close();
  await closeFactories();
});

beforeEach(() => {
  outbox.clear();
  resetAuthRateLimits();
});

describe("the listed arm", () => {
  it("opens a private event to a listed, active non-member — and nothing to an unverified one", async () => {
    const id = await inviteOnlyEvent({ isPrivate: true });
    // Mixed case and padding on the way in; the account's own address is mixed case too.
    expect((await invite(id, [`  ${guest.email.toUpperCase()} `, unverified.email])).statusCode).toBe(200);

    const seen = await read(id, guest);
    expect(seen.statusCode).toBe(200);
    expect(seen.json().data.can).toMatchObject({ rsvp: true, requestAttendance: false, readDiscussion: true });
    expect((await get(`/api/v1/events/${id}/posts`, guest)).statusCode).toBe(200);

    expect((await read(id, unverified)).statusCode).toBe(404);
    expect((await read(id, stranger)).statusCode).toBe(404);
    expect((await read(id, null)).statusCode).toBe(404);

    // The RLS twins say the same, as the guest and as the stranger.
    const asViewer = (user: SeededUser) =>
      withData({ id: user.id, isStaff: false }, async (ctx) => {
        const [row] = await ctx.tx.execute<{ inside: boolean; opens: boolean }>(
          sql`SELECT app_can_see_event(${id}) AS inside, app_event_visible(${id}, true) AS opens`,
        );
        return row;
      });
    expect(await asViewer(guest)).toEqual({ inside: true, opens: true });
    expect(await asViewer(stranger)).toEqual({ inside: false, opens: false });

    // Switched off, the list grants nothing (and is kept).
    expect((await send("PATCH", `/api/v1/events/${id}`, host, { inviteOnly: false })).statusCode).toBe(200);
    expect((await read(id, guest)).statusCode).toBe(404);
    expect(await asViewer(guest)).toEqual({ inside: false, opens: false });
  });
});

describe("RSVP and request", () => {
  it("refuses a non-listed member's RSVP with approvalRequired, and lets the listed one straight in", async () => {
    const id = await inviteOnlyEvent();
    await invite(id, [guest.email]);
    const shown = (await read(id, member)).json().data;
    expect(shown.can).toMatchObject({ rsvp: false, requestAttendance: true, manageAttendance: false });
    expect(shown.pendingRequestCount).toBeNull();

    const refused = await send("PUT", `/api/v1/events/${id}/rsvp`, member, { status: "going" });
    expect(refused.statusCode).toBe(403);
    expect(refused.json().error.code).toBe("approvalRequired");

    const ok = await send("PUT", `/api/v1/events/${id}/rsvp`, guest, { status: "going" });
    expect(ok.statusCode).toBe(200);
    expect(ok.json().data.myRsvp).toBe("going");
    // The editor answers their own event without asking.
    expect((await send("PUT", `/api/v1/events/${id}/rsvp`, host, { status: "going" })).statusCode).toBe(200);
  });

  it("creates, rewrites and withdraws a pending request — which is never an RSVP", async () => {
    const id = await inviteOnlyEvent({ capacity: 1 });
    await send("PUT", `/api/v1/events/${id}/rsvp`, host, { status: "going" });

    // Full, and the request is still taken: a pending request holds no seat.
    const first = await request(id, member, { note: "Må jeg komme?" });
    expect(first.statusCode).toBe(200);
    expect(first.json().data).toMatchObject({
      myRsvp: null,
      myAttendanceRequest: { status: "pending", note: "Må jeg komme?", responseMessage: null },
      rsvpSummary: { goingCount: 1, interestedCount: 0, notGoingCount: 0 },
    });
    expect((await request(id, member, { note: "Ny note" })).json().data.myAttendanceRequest.note).toBe("Ny note");

    const shown = (await read(id, member)).json().data;
    expect(shown.myRsvp).toBeNull();
    expect(shown.myAttendanceRequest.status).toBe("pending");
    expect(shown.can).toMatchObject({ rsvp: false, requestAttendance: false });
    expect(shown.rsvpSummary).toEqual({ goingCount: 1, interestedCount: 0, notGoingCount: 0 });
    expect((await read(id, host)).json().data.pendingRequestCount).toBe(1);

    // Not on the attendee sheet, under any filter it accepts.
    const sheet = await get(`/api/v1/events/${id}/rsvps`, host);
    expect(sheet.json().data.map((r: { user: { id: number } }) => r.user.id)).toEqual([host.id]);

    // DELETE /rsvp never removes a request.
    await send("DELETE", `/api/v1/events/${id}/rsvp`, member);
    expect(await statusOf(id, member.id)).toBe("requested");

    const withdrawn = await send("DELETE", `/api/v1/events/${id}/attendance-request`, member);
    expect(withdrawn.statusCode).toBe(200);
    expect(withdrawn.json().data.myAttendanceRequest).toBeNull();
    expect(await statusOf(id, member.id)).toBeNull();
    expect((await request(id, member)).statusCode).toBe(200);
  });

  it("makes a decline final for the requester and shows them the organisers' message", async () => {
    const id = await inviteOnlyEvent();
    await request(id, member);
    const declined = await decide(id, { userIds: [member.id], decision: "decline", message: "Desværre fuldt" });
    expect(declined.statusCode).toBe(200);
    expect(declined.json().data).toMatchObject({ approved: 0, declined: 1, pendingRequestCount: 0 });

    const shown = (await read(id, member)).json().data;
    expect(shown.myAttendanceRequest).toMatchObject({ status: "declined", responseMessage: "Desværre fuldt" });
    expect(shown.myRsvp).toBeNull();
    expect(shown.can).toMatchObject({ rsvp: false, requestAttendance: false });

    expect((await request(id, member)).statusCode).toBe(409);
    const rsvp = await send("PUT", `/api/v1/events/${id}/rsvp`, member, { status: "going" });
    expect(rsvp.json().error.code).toBe("approvalRequired");
    // Neither delete removes it.
    const del = await send("DELETE", `/api/v1/events/${id}/attendance-request`, member);
    expect(del.json().data.myAttendanceRequest.status).toBe("declined");
    await send("DELETE", `/api/v1/events/${id}/rsvp`, member);
    expect(await statusOf(id, member.id)).toBe("declined");

    // The list does not beat a decline.
    await invite(id, [member.email]);
    expect((await send("PUT", `/api/v1/events/${id}/rsvp`, member, { status: "going" })).statusCode).toBe(403);
  });

  it("answers 409 to a listed viewer's request and on an event that is not invite-only", async () => {
    const id = await inviteOnlyEvent();
    await invite(id, [guest.email]);
    expect((await request(id, guest)).statusCode).toBe(409);
    const plain = await inviteOnlyEvent({ inviteOnly: false });
    expect((await request(plain, member)).statusCode).toBe(409);
  });
});

describe("the editors", () => {
  it("carries the organizers' question: set on create, trimmed, cleared by blank or null (OSO-1340)", async () => {
    const id = await inviteOnlyEvent({ requestQuestion: "  Hvem kender du i foreningen? " });
    expect((await read(id, member)).json().data.requestQuestion).toBe("Hvem kender du i foreningen?");
    const blank = await send("PATCH", `/api/v1/events/${id}`, host, { requestQuestion: "   " });
    expect(blank.json().data.requestQuestion).toBeNull();
    await send("PATCH", `/api/v1/events/${id}`, host, { requestQuestion: "Hvorfor vil du med?" });
    expect((await send("PATCH", `/api/v1/events/${id}`, host, { requestQuestion: null })).json().data.requestQuestion).toBeNull();
    expect((await send("PATCH", `/api/v1/events/${id}`, host, { requestQuestion: "x".repeat(301) })).statusCode).toBe(422);
  });

  it("serves the question only while the event takes requests, and always to its editors (OSO-1340)", async () => {
    const id = await inviteOnlyEvent({ requestQuestion: "Hvorfor vil du med?" });
    expect((await send("PATCH", `/api/v1/events/${id}`, host, { inviteOnly: false })).statusCode).toBe(200);
    expect((await read(id, member)).json().data.requestQuestion).toBeNull();
    // Kept for the form, and asked again once requests are back on.
    expect((await read(id, host)).json().data.requestQuestion).toBe("Hvorfor vil du med?");
    await send("PATCH", `/api/v1/events/${id}`, host, { inviteOnly: true });
    expect((await read(id, member)).json().data.requestQuestion).toBe("Hvorfor vil du med?");
  });

  it("tells the editors who is asking: MitID, member since, the groups they share, and whether they can write (OSO-1340)", async () => {
    // A public group, so a stranger who shares nothing with the host can open the event and ask.
    const open = await createGroup({ privacyLevel: "public_group", slug: uniq("aaben") });
    await createMembership(host.id, open.id, { role: "admin" });
    const res = await send("POST", "/api/v1/events", host, {
      title: uniq("efter-invitation"),
      startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      groupIds: [open.id],
      inviteOnly: true,
    });
    const id = res.json().data.id as number;
    const verifiedAt = new Date("2026-01-02T03:04:05.000Z");
    await admin`
      INSERT INTO user_profiles (user_id, verified_at) VALUES (${member.id}, ${verifiedAt})
      ON CONFLICT (user_id) DO UPDATE SET verified_at = EXCLUDED.verified_at`;
    expect((await request(id, member, { note: "Jeg er Medlem En" })).statusCode).toBe(200);
    expect((await request(id, stranger)).statusCode).toBe(200);

    const rows = (await get(`/api/v1/events/${id}/attendance-requests`, host)).json().data as Record<string, unknown>[];
    const users = await admin<{ id: number; created_at: Date }[]>`
      SELECT id, created_at FROM users WHERE id IN (${member.id}, ${stranger.id})`;
    const createdOf = (userId: number) => users.find((u) => Number(u.id) === userId)!.created_at.toISOString();
    expect(rows).toMatchObject([
      {
        user: { id: member.id },
        note: "Jeg er Medlem En",
        mitIdVerifiedAt: verifiedAt.toISOString(),
        memberSince: createdOf(member.id),
        // The private group they are both in; the public one holds only the host.
        sharedGroups: { groups: [{ id: group.id }], total: 1 },
        can: { message: true },
      },
      {
        user: { id: stranger.id },
        mitIdVerifiedAt: null,
        memberSince: createdOf(stranger.id),
        sharedGroups: null,
        // OSO-1341: a 1:1 needs no shared group...
        can: { message: true },
      },
    ]);

    // ...unless the requester takes messages from shared groups only.
    await admin`
      INSERT INTO user_profiles (user_id, dm_shared_groups_only) VALUES (${stranger.id}, true)
      ON CONFLICT (user_id) DO UPDATE SET dm_shared_groups_only = EXCLUDED.dm_shared_groups_only`;
    const again = (await get(`/api/v1/events/${id}/attendance-requests`, host)).json().data as Record<string, unknown>[];
    expect(again).toMatchObject([{ can: { message: true } }, { can: { message: false } }]);
  });

  it("approves in bulk all-or-nothing against capacity, and declines an attendee off the event", async () => {
    const id = await inviteOnlyEvent({ capacity: 2 });
    await send("PUT", `/api/v1/events/${id}/rsvp`, host, { status: "going" });
    await request(id, member);
    await request(id, member2);

    const both = await decide(id, { userIds: [member.id, member2.id], decision: "approve" });
    expect(both.statusCode).toBe(409);
    expect(both.json().error.code).toBe("eventAtCapacity");
    expect(await statusOf(id, member.id)).toBe("requested");
    expect(await statusOf(id, member2.id)).toBe("requested");

    const one = await decide(id, { userIds: [member.id, stranger.id], decision: "approve" });
    expect(one.json().data).toMatchObject({
      approved: 1,
      declined: 0,
      pendingRequestCount: 1,
      rsvpSummary: { goingCount: 2 },
    });
    expect((await read(id, member)).json().data).toMatchObject({ myRsvp: "going", myAttendanceRequest: null });

    // Removing an attendee is declining them; the seat frees up.
    const removed = await decide(id, { userIds: [member.id, member2.id], decision: "decline" });
    expect(removed.json().data).toMatchObject({ declined: 2, pendingRequestCount: 0, rsvpSummary: { goingCount: 1 } });
    expect(await statusOf(id, member.id)).toBe("declined");

    // A decline is reversible by the editors, and a message is decline-only.
    expect((await decide(id, { userIds: [member.id], decision: "approve", message: "x" })).statusCode).toBe(422);
    expect((await decide(id, { userIds: [member.id], decision: "approve" })).json().data.approved).toBe(1);

    const declinedTab = await get(`/api/v1/events/${id}/attendance-requests?status=declined`, host);
    expect(declinedTab.json().data.map((r: { user: { id: number } }) => r.user.id)).toEqual([member2.id]);
    // Nobody else may decide, list or read the requests.
    expect((await send("POST", `/api/v1/events/${id}/attendance-requests/decisions`, member3, {
      userIds: [member2.id],
      decision: "approve",
    })).statusCode).toBe(403);
    expect((await get(`/api/v1/events/${id}/attendance-requests`, member3)).statusCode).toBe(403);
    expect((await get(`/api/v1/events/${id}/invitees`, member3)).statusCode).toBe(403);
    expect((await get(`/api/v1/events/${id}/invitees`, stranger)).statusCode).toBe(404);
  });

  it("replaces the list, refuses an invalid address, and approves newly listed requests while seats last", async () => {
    const id = await inviteOnlyEvent({ capacity: 2 });
    await send("PUT", `/api/v1/events/${id}/rsvp`, host, { status: "going" });
    await request(id, member);
    await request(id, member2);

    const bad = await invite(id, [member.email, "ikke-en-adresse"]);
    expect(bad.statusCode).toBe(422);
    expect(bad.json().error.fields[0].path).toBe("emails.1");
    expect(await statusOf(id, member.id)).toBe("requested");

    const saved = await invite(id, [
      member.email.toUpperCase(),
      ` ${member.email} `,
      member2.email,
      "ingen-konto@example.test",
    ]);
    expect(saved.statusCode).toBe(200);
    // Oldest first: member got the one seat, member2 stays pending.
    expect(saved.json().data).toMatchObject({
      added: 3,
      removed: 0,
      autoApproved: 1,
      counts: { total: 3, attending: 1, declined: 0, notResponded: 2 },
    });
    expect(await statusOf(id, member.id)).toBe("going");
    expect(await statusOf(id, member2.id)).toBe("requested");
    const byEmail = Object.fromEntries(
      saved.json().data.invitees.map((i: { email: string; status: string }) => [i.email, i.status]),
    );
    expect(byEmail[member.email.toLowerCase()]).toBe("attending");
    expect(byEmail["ingen-konto@example.test"]).toBe("not_responded");

    // Replace: removing an address removes nobody from the event.
    const replaced = await invite(id, ["ingen-konto@example.test"]);
    expect(replaced.json().data).toMatchObject({ added: 0, removed: 2, counts: { total: 1 } });
    expect(await statusOf(id, member.id)).toBe("going");
    expect((await get(`/api/v1/events/${id}/invitees`, host)).json().data.invitees).toEqual([
      { email: "ingen-konto@example.test", status: "not_responded" },
    ]);
  });

  it("settles the pending requests when invite-only is switched off: going while seats last, then interested", async () => {
    const id = await inviteOnlyEvent({ capacity: 2 });
    await send("PUT", `/api/v1/events/${id}/rsvp`, host, { status: "going" });
    await request(id, member);
    await request(id, member2);
    await request(id, member3);
    await decide(id, { userIds: [member3.id], decision: "decline" });

    const res = await send("PATCH", `/api/v1/events/${id}`, host, { inviteOnly: false });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ inviteOnly: false, pendingRequestCount: null });
    expect(await statusOf(id, member.id)).toBe("going");
    expect(await statusOf(id, member2.id)).toBe("interested");
    expect(await statusOf(id, member3.id)).toBe("declined");
    // And they stay out: a member, on an event no longer invite-only, still
    // may not answer over the decline.
    expect((await read(id, member3)).json().data.can.rsvp).toBe(false);
    const rsvp = await send("PUT", `/api/v1/events/${id}/rsvp`, member3, { status: "going" });
    expect(rsvp.statusCode).toBe(403);
    expect(await statusOf(id, member3.id)).toBe("declined");
  });

  it("names only people still waiting in the organiser's bell: a request approved, declined, withdrawn or settled takes its row (OSO-1305)", async () => {
    const asking = async (id: number) =>
      (await admin<{ actor_id: string }[]>`
        SELECT actor_id FROM notifications
         WHERE user_id = ${host.id} AND notification_type = 1029 AND (data->>'event_id')::bigint = ${id}
         ORDER BY actor_id`).map((r) => Number(r.actor_id));
    const byId = (...users: SeededUser[]) => users.map((u) => u.id).sort((a, b) => a - b);

    const id = await inviteOnlyEvent();
    for (const m of [member, member2, member3]) await request(id, m);
    expect(await asking(id)).toEqual(byId(member, member2, member3));

    await decide(id, { userIds: [member.id], decision: "approve" });
    await decide(id, { userIds: [member2.id], decision: "decline" });
    expect((await send("DELETE", `/api/v1/events/${id}/attendance-request`, member3)).statusCode).toBe(200);
    expect(await asking(id)).toEqual([]);

    // A request made again after a withdrawal rings again, and stays while it waits.
    await request(id, member3);
    await decide(id, { userIds: [member.id], decision: "decline" });
    // The function checks for itself: handed a requester still waiting, it leaves their row.
    await admin`SELECT app_withdraw_attendance_request_notifications(${id}, ${`{${member3.id}}`}::bigint[])`;
    expect(await asking(id)).toEqual([member3.id]);

    // Switching invite-only off settles everybody still waiting.
    expect((await send("PATCH", `/api/v1/events/${id}`, host, { inviteOnly: false })).statusCode).toBe(200);
    expect(await asking(id)).toEqual([]);
  });

  it("never locks an editor out of their own event, even once declined by another", async () => {
    const id = await inviteOnlyEvent();
    expect((await send("PUT", `/api/v1/events/${id}/editors/${member.id}`, host)).statusCode).toBe(204);
    await send("PUT", `/api/v1/events/${id}/rsvp`, host, { status: "going" });
    const removed = await app.inject({
      method: "POST",
      url: `/api/v1/events/${id}/attendance-requests/decisions`,
      headers: { ...CLIENT, cookie: cookies[member.id]!, "idempotency-key": randomUUID() },
      payload: { userIds: [host.id], decision: "decline" },
    });
    expect(removed.json().data).toMatchObject({ declined: 1 });

    const shown = (await read(id, host)).json().data;
    expect(shown.can.rsvp).toBe(true);
    expect(shown.myAttendanceRequest).toBeNull();
    expect((await send("PUT", `/api/v1/events/${id}/rsvp`, host, { status: "going" })).statusCode).toBe(200);
    expect(await statusOf(id, host.id)).toBe("going");
  });

  it("will not rewrite a settled row as a request when the decision lands first", async () => {
    // The route checked a pending request; an editor approved before the lock.
    const id = await inviteOnlyEvent();
    await request(id, member);
    await decide(id, { userIds: [member.id], decision: "approve" });
    await expect(
      withData({ id: member.id, isStaff: false }, (ctx) =>
        requestAttendance(ctx, { eventId: id, userId: member.id, note: "igen", joinGroupId: null }),
      ),
    ).rejects.toMatchObject({ code: "conflict" });
    expect(await statusOf(id, member.id)).toBe("going");
  });

  it("tells a waiting requester when the event is cancelled", async () => {
    const id = await inviteOnlyEvent();
    await request(id, member2);
    expect((await send("DELETE", `/api/v1/events/${id}`, host)).statusCode).toBeLessThan(300);
    const told = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications
       WHERE user_id = ${member2.id} AND notification_type = 1010
         AND (data->>'event_id')::bigint = ${id}`;
    expect(told[0]!.n).toBe(1);
  });

  it("shows who is coming only to the editors and the attendees", async () => {
    const id = await inviteOnlyEvent();
    await invite(id, [guest.email]);
    await send("PUT", `/api/v1/events/${id}/rsvp`, guest, { status: "going" });
    await request(id, member);

    const toMember = (await read(id, member)).json().data;
    expect(toMember.goingAvatars).toEqual([]);
    expect(toMember.rsvpSummary.goingCount).toBe(1);
    expect((await get(`/api/v1/events/${id}/rsvps`, member)).statusCode).toBe(403);

    for (const user of [host, guest]) {
      expect((await read(id, user)).json().data.goingAvatars.map((a: { id: number }) => a.id)).toEqual([guest.id]);
      expect((await get(`/api/v1/events/${id}/rsvps`, user)).statusCode).toBe(200);
    }
  });
});

describe("the signed-out sign-up", () => {
  let publicGroup: SeededGroup;

  beforeAll(async () => {
    publicGroup = await createGroup({ privacyLevel: "private_group", slug: uniq("offentlig") });
    await createMembership(host.id, publicGroup.id, { role: "admin" });
  });

  const signUp = (eventId: number, email: string, extra: Record<string, unknown> = {}) =>
    app.inject({
      method: "POST",
      url: `/api/v1/events/${eventId}/signups`,
      headers: { ...CLIENT, "content-type": "application/json" },
      payload: { email, firstName: "Ny", lastName: "Deltager", ...extra },
    });

  const redeem = (email: string) => {
    const token = TOKEN.exec(outbox.to(email).at(-1)!.text)![1]!;
    return app.inject({
      method: "POST",
      url: "/api/v1/event-signups/redeem",
      headers: { ...CLIENT, "content-type": "application/json" },
      payload: { token },
    });
  };

  it("lands a listed address going and any other as a request with its note", async () => {
    const res = await send("POST", "/api/v1/events", host, {
      title: uniq("offentlig-invitation"),
      startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      groupIds: [publicGroup.id],
      isPublic: true,
      openSignup: true,
      inviteOnly: true,
      capacity: 1,
    });
    expect(res.statusCode).toBe(201);
    const id = res.json().data.id as number;
    await send("PUT", `/api/v1/events/${id}/rsvp`, host, { status: "going" });
    const listed = `${uniq("inviteret")}@example.test`;
    const other = `${uniq("anden")}@example.test`;
    await invite(id, [listed]);

    // Full, and the form still takes it: it may land as a request.
    expect((await signUp(id, other, { note: "Jeg kender Vaert" })).statusCode).toBe(202);
    const asked = await redeem(other);
    expect(asked.statusCode).toBe(200);
    expect(asked.json().data).toMatchObject({
      requestPending: true,
      outcome: "failed",
      redirect: `/begivenheder/${id}?tilmelding=requested&velkommen=1`,
    });
    const [row] = await admin<{ status: string; request_note: string }[]>`
      SELECT r.status::text AS status, r.request_note FROM event_rsvps r
        JOIN users u ON u.id = r.user_id
       WHERE r.event_id = ${id} AND lower(u.email) = ${other}`;
    expect(row).toEqual({ status: "requested", request_note: "Jeg kender Vaert" });

    // Listed: the normal path — full, so interested — and no request.
    expect((await signUp(id, listed)).statusCode).toBe(202);
    const direct = await redeem(listed);
    expect(direct.json().data).toMatchObject({ requestPending: false, outcome: "interested" });

    // Declined, and still on the list: signing up again does not get them in.
    const listedId = Number((await admin<{ id: string }[]>`SELECT id FROM users WHERE lower(email) = ${listed}`)[0]!.id);
    const declinedRes = await decide(id, { userIds: [listedId], decision: "decline" });
    expect(declinedRes.json()).toMatchObject({ data: { declined: 1 } });
    await send("PATCH", `/api/v1/events/${id}`, host, { capacity: 5 });
    expect((await signUp(id, listed)).statusCode).toBe(202);
    expect((await redeem(listed)).json().data).toMatchObject({ requestPending: false, outcome: "closed" });
    expect(await statusOf(id, listedId)).toBe("declined");
  });
});

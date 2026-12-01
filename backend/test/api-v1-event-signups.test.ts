import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAuthRateLimits } from "../src/auth/rate-limit.ts";
import { resetConfig } from "../src/config.ts";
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
import { BROWSER, createEmailToken, createInvite, createSignedInUser, expectBodyToken, expectCookieOnly, rotatePassword } from "./auth-helpers.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
import { signIn } from "./groups-factories.ts";
import { installMailOutbox, restoreMailOutbox, type MailOutbox } from "./mail-helpers.ts";

/**
 * THE ANONYMOUS SIGN-UP FORM ON A PUBLIC EVENT — OSO-785 (PR B),
 * src/routes/v1/event-signups.ts.
 *
 * What these pin: the form answers the same empty 202 whatever the address,
 * and records nothing but a mailed token; the click is what activates (no
 * password), signs in and answers the event — `interested` if it filled up,
 * nothing if open sign-up was switched off — through `/event-signups/redeem`,
 * for a new account and an existing one alike.
 */

const CLIENT = { "x-theta-client": "theta-test/1.0" };
const TOKEN = /\/tilmelding\/(k[0-9]+\.[a-f0-9]+)/;

let app: FastifyInstance;
let outbox: MailOutbox;
let host: SeededUser;
let hostCookie: string;
let closed: SeededGroup;

const post = (url: string, payload: Record<string, unknown>) =>
  app.inject({ method: "POST", url, headers: { ...CLIENT, "content-type": "application/json" }, payload });

const signUp = (eventId: number, email: string, extra: Record<string, unknown> = {}) =>
  post(`/api/v1/events/${eventId}/signups`, { email, firstName: "Ny", lastName: "Deltager", ...extra });

/** The token in the last mail to `email`, and the mail. */
function mailed(email: string): { token: string; text: string; kind: string; subject: string } {
  const mail = outbox.to(email).at(-1);
  expect(mail).toBeTruthy();
  const token = TOKEN.exec(mail!.text)?.[1];
  expect(token).toBeTruthy();
  return { token: token!, text: mail!.text, kind: mail!.kind, subject: mail!.subject };
}

async function event(extra: Record<string, unknown> = {}): Promise<{ id: number; title: string }> {
  const title = uniq("tilmelding");
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/events",
    headers: { ...CLIENT, cookie: hostCookie, "idempotency-key": randomUUID() },
    payload: {
      title,
      startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      groupIds: [closed.id],
      isPublic: true,
      openSignup: true,
      signupGroupId: closed.id,
      ...extra,
    },
  });
  expect(res.statusCode).toBe(201);
  return { id: res.json().data.id as number, title };
}

const rsvpOf = async (eventId: number, userId: number) =>
  (await admin<{ status: string }[]>`
    SELECT status FROM event_rsvps WHERE event_id = ${eventId} AND user_id = ${userId}`)[0]?.status ?? null;

const userByEmail = async (email: string) =>
  (await admin<
    { id: string; active: boolean; password_hash: string | null; first_name: string | null; last_name: string | null }[]
  >`
    SELECT id, active, password_hash, first_name, last_name FROM users WHERE lower(email) = ${email}`)[0];

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  outbox = installMailOutbox();
  host = await createUser({ name: "Vært" });
  closed = await createGroup({ privacyLevel: "private_group", slug: uniq("lukket") });
  await createMembership(host.id, closed.id, { role: "admin" });
  hostCookie = await signIn(host.id);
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

describe("POST /events/{id}/signups", () => {
  it("answers the same empty 202 for a new address and an existing account, and mails the difference", async () => {
    const { id, title } = await event();
    const fresh = `${uniq("ny")}@example.test`;
    const member = await createUser({ name: "Har Konto" });

    const a = await signUp(id, fresh, { joinGroup: true });
    const b = await signUp(id, member.email);
    expect(a.statusCode).toBe(202);
    expect(b.statusCode).toBe(202);
    const strip = (body: string) => body.replace(/"requestId":"[^"]*"/, "");
    expect(strip(a.body)).toBe(strip(b.body));

    // New: an inactive account with no password AND NO NAME — the name rides
    // on the 48-hour signup token, with the group the box named.
    const created = await userByEmail(fresh);
    expect(created).toMatchObject({ active: false, password_hash: null, first_name: null, last_name: null });
    const toNew = mailed(fresh);
    expect(toNew.subject).toContain(title);
    expect(toNew.text).toContain(`/tilmelding/${toNew.token}?begivenhed=${id}`);
    const [row] = await admin<
      { scope: string; event_id: string; join_group_id: string; first_name: string; last_name: string }[]
    >`
      SELECT scope, event_id, join_group_id, first_name, last_name FROM email_tokens WHERE user_id = ${created!.id}`;
    expect({ ...row, event_id: Number(row!.event_id), join_group_id: Number(row!.join_group_id) }).toEqual({
      scope: "signup",
      event_id: id,
      join_group_id: closed.id,
      first_name: "Ny",
      last_name: "Deltager",
    });

    // Existing: a login token — to the same page.
    const toMember = mailed(member.email);
    expect(toMember.kind).toBe("login_code");
    expect(toMember.text).toContain(`/tilmelding/${toMember.token}?begivenhed=${id}`);
    expect(await rsvpOf(id, member.id)).toBeNull();
  });

  it("is a 404 where open sign-up is not in force, and a 409 when the event is full", async () => {
    const plain = await event({ openSignup: false, signupGroupId: null });
    expect((await signUp(plain.id, `${uniq("a")}@example.test`)).statusCode).toBe(404);

    const full = await event({ capacity: 1 });
    const goer = await createUser({ name: "Først" });
    await admin`INSERT INTO event_rsvps (event_id, user_id, status) VALUES (${full.id}, ${goer.id}, 'going')`;
    const res = await signUp(full.id, `${uniq("b")}@example.test`);
    expect(res.statusCode).toBe(409);
    expect(outbox.all).toHaveLength(0);
  });

  it("spends the earlier link when the form is sent again: the newest mail is the one that works", async () => {
    const { id } = await event();
    const email = `${uniq("igen")}@example.test`;
    await signUp(id, email);
    const first = mailed(email).token;
    await signUp(id, email);
    const second = mailed(email).token;
    expect((await post("/api/v1/event-signups/redeem", { token: first })).statusCode).toBe(410);
    expect((await post("/api/v1/event-signups/redeem", { token: second })).statusCode).toBe(200);
  });

  it("answers 202 and mails nothing when a deleted account still holds the address", async () => {
    // The lost-race shape, deterministically: no live account is found, and
    // the insert still collides with `users_email_key`. That was a 500.
    const gone = await createUser({ name: "Slettet", deletedAt: new Date() });
    const { id } = await event();
    const res = await signUp(id, gone.email.toLowerCase());
    expect(res.statusCode).toBe(202);
    expect(outbox.all).toHaveLength(0);
  });

  it("answers 202 to every one of several submits racing for one new address", async () => {
    const { id } = await event();
    const email = `${uniq("kapl")}@example.test`;
    const answers = await Promise.all([1, 2, 3].map(() => signUp(id, email)));
    expect(answers.map((r) => r.statusCode)).toEqual([202, 202, 202]);
    expect((await admin`SELECT 1 FROM users WHERE lower(email) = ${email}`).length).toBe(1);
    expect(outbox.to(email)).toHaveLength(3);
  });
});

describe("the sign-up form's rate limits", () => {
  // Off in the suite; read per call by `chargeAuthAttempt`, as test/api-v1-auth.test.ts does.
  beforeAll(() => {
    process.env.RATE_LIMIT_ENABLED = "1";
    resetConfig();
  });
  afterAll(() => {
    delete process.env.RATE_LIMIT_ENABLED;
    resetConfig();
  });

  it("lets a crowd behind one address sign up, and still caps one inbox at 5 an hour", async () => {
    const { id } = await event();
    // `registration`'s per-origin 10 refused the eleventh of these (QA, on a dev box).
    const crowd: number[] = [];
    for (let i = 0; i < 15; i++) crowd.push((await signUp(id, `${uniq(`gaest${i}`)}@example.test`)).statusCode);
    expect(crowd.every((code) => code === 202)).toBe(true);

    const email = `${uniq("igen")}@example.test`;
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await signUp(id, email)).statusCode);
    expect(codes).toEqual([202, 202, 202, 202, 202, 429]);
  });
});

describe("POST /event-signups/redeem", () => {
  it("activates without a password, signs in, answers going and asks to join — once", async () => {
    const { id } = await event();
    const email = `${uniq("ny")}@example.test`;
    await signUp(id, email, { joinGroup: true });
    const { token } = mailed(email);

    const res = await post("/api/v1/event-signups/redeem", { token });
    expect(res.statusCode).toBe(200);
    const body = res.json().data;
    expect(body).toMatchObject({ outcome: "going", redirect: `/begivenheder/${id}?tilmelding=going&velkommen=1` });
    expect(res.cookies.some((c) => c.name === "_t")).toBe(true);

    // Named now, by the token: the clicker proved the address.
    const user = await userByEmail(email);
    expect(user).toMatchObject({ active: true, password_hash: null, first_name: "Ny", last_name: "Deltager" });
    expect(await rsvpOf(id, Number(user!.id))).toBe("going");
    const [m] = await admin<{ status: string; via_event_id: string }[]>`
      SELECT status, via_event_id FROM memberships WHERE user_id = ${user!.id} AND group_id = ${closed.id}`;
    expect({ status: m!.status, via: Number(m!.via_event_id) }).toEqual({ status: "pending", via: id });

    expect((await post("/api/v1/event-signups/redeem", { token })).statusCode).toBe(410);
  });

  /**
   * OSO-1486: the invitation to the group its "bliv medlem" names lets them in,
   * past the approval a private group asks of anybody else (the test above);
   * the inviter is told, and the admins are not asked to approve. OSO-1353:
   * the rest of the address's invitations are claimed as `invited`.
   */
  it("lets an invited address into the group it asked for, and claims the rest (OSO-1353, OSO-1486)", async () => {
    const { id } = await event();
    const email = `${uniq("inviteret")}@example.test`;
    const other = await createGroup({ privacyLevel: "private_group", slug: uniq("anden") });
    const invited = await createInvite({ groupId: closed.id, invitedById: host.id, email });
    const elsewhere = await createInvite({ groupId: other.id, invitedById: host.id, email });
    await signUp(id, email, { joinGroup: true });

    const res = await post("/api/v1/event-signups/redeem", { token: mailed(email).token });
    expect(res.statusCode, res.body).toBe(200);
    const user = await userByEmail(email);
    expect(await rsvpOf(id, Number(user!.id))).toBe("going");
    const rows = await admin<{ group_id: string; status: string }[]>`
      SELECT group_id, status FROM memberships WHERE user_id = ${user!.id}`;
    expect(Object.fromEntries(rows.map((r) => [Number(r.group_id), r.status]))).toEqual({
      [closed.id]: "active",
      [other.id]: "invited",
    });
    const [claimed] = await admin<{ user_id: string }[]>`SELECT user_id FROM invites WHERE id = ${elsewhere.id}`;
    expect(Number(claimed!.user_id)).toBe(Number(user!.id));
    const [accepted] = await admin<{ accepted_at: Date | null }[]>`SELECT accepted_at FROM invites WHERE id = ${invited.id}`;
    expect(accepted!.accepted_at).not.toBeNull();
    const told = await admin<{ notification_type: number }[]>`
      SELECT notification_type FROM notifications WHERE user_id = ${host.id} AND actor_id = ${user!.id}`;
    expect(told.map((n) => n.notification_type)).toContain(NOTIFICATION_TYPES.inviteAccepted);
    expect(told.map((n) => n.notification_type)).not.toContain(NOTIFICATION_TYPES.membershipRequest);
  });

  /** The invitation, after a redeem of `email`'s sign-up: bound to whom, accepted or not. */
  const inviteState = async (inviteId: number) =>
    (await admin<{ user_id: string | null; accepted_at: Date | null }[]>`
      SELECT user_id, accepted_at FROM invites WHERE id = ${inviteId}`)[0]!;
  const membershipIn = async (userId: number, groupId: number) =>
    (await admin<{ status: string }[]>`
      SELECT status FROM memberships WHERE user_id = ${userId} AND group_id = ${groupId}`)[0]?.status ?? null;

  it("claims but does not accept an invitation when open sign-up was switched off (OSO-1486)", async () => {
    const { id } = await event();
    const email = `${uniq("lukket")}@example.test`;
    const invite = await createInvite({ groupId: closed.id, invitedById: host.id, email });
    await signUp(id, email, { joinGroup: true });
    const { token } = mailed(email);
    await admin`UPDATE events SET open_signup = false WHERE id = ${id}`;

    const res = await post("/api/v1/event-signups/redeem", { token });
    expect(res.json().data).toMatchObject({ outcome: "closed" });
    const user = await userByEmail(email);
    expect(await membershipIn(Number(user!.id), closed.id)).toBe("invited");
    const state = await inviteState(invite.id);
    expect({ user: Number(state.user_id), accepted: state.accepted_at }).toEqual({ user: Number(user!.id), accepted: null });
  });

  it("leaves an invite-only event's request as it was: the invitation is claimed, not accepted (OSO-1486)", async () => {
    const { id } = await event({ inviteOnly: true });
    const email = `${uniq("anmoder")}@example.test`;
    const invite = await createInvite({ groupId: closed.id, invitedById: host.id, email });
    await signUp(id, email, { joinGroup: true });

    const res = await post("/api/v1/event-signups/redeem", { token: mailed(email).token });
    expect(res.json().data).toMatchObject({ outcome: "failed", requestPending: true });
    const user = await userByEmail(email);
    expect(await rsvpOf(id, Number(user!.id))).toBe("requested");
    expect(await membershipIn(Number(user!.id), closed.id)).toBe("invited");
    expect((await inviteState(invite.id)).accepted_at).toBeNull();
  });

  /** As `PUT /groups/{ref}/membership` for an invited viewer: the admin chose them, so the rule does not overrule it. */
  it("lets an invited address into a group that requires a verification they do not hold (OSO-1486)", async () => {
    process.env.THETA_INTEROP = "1";
    resetConfig();
    try {
      const gated = await createGroup({ privacyLevel: "private_group", slug: uniq("kraever") });
      await createMembership(host.id, gated.id, { role: "admin" });
      const [provider] = await admin<{ id: string }[]>`
        INSERT INTO verification_providers (slug, name, short_name, issuer, client_id, client_secret_enc,
                                            scopes, badge_claim, verify_label, signup_label)
        VALUES (${uniq("nf")}, 'NF', 'NF', 'https://nf.test', 'c', 'x', 'openid', 'b', 'Bekræft', 'Bliv medlem')
        RETURNING id`;
      await admin`
        INSERT INTO group_verification_rules (group_id, provider_id, kind, claim_path, equals)
        VALUES (${gated.id}, ${provider!.id}, 'require', 'dn_medlem', 'true'::jsonb)`;
      const { id } = await event({ groupIds: [gated.id], signupGroupId: gated.id });
      const email = `${uniq("gated")}@example.test`;
      const invite = await createInvite({ groupId: gated.id, invitedById: host.id, email });
      await signUp(id, email, { joinGroup: true });

      const res = await post("/api/v1/event-signups/redeem", { token: mailed(email).token });
      expect(res.json().data).toMatchObject({ outcome: "going" });
      const user = await userByEmail(email);
      expect(await membershipIn(Number(user!.id), gated.id)).toBe("active");
      expect((await inviteState(invite.id)).accepted_at).not.toBeNull();
      // The rule does bite: an address with no invitation joins nothing.
      const stranger = `${uniq("uden")}@example.test`;
      await signUp(id, stranger, { joinGroup: true });
      await post("/api/v1/event-signups/redeem", { token: mailed(stranger).token });
      expect(await membershipIn(Number((await userByEmail(stranger))!.id), gated.id)).toBeNull();
    } finally {
      delete process.env.THETA_INTEROP;
      resetConfig();
    }
  });

  it("records interested when the event filled up before the click", async () => {
    const { id } = await event({ capacity: 1 });
    const email = `${uniq("ny")}@example.test`;
    await signUp(id, email);
    const { token } = mailed(email);
    const goer = await createUser({ name: "Hurtig" });
    await admin`INSERT INTO event_rsvps (event_id, user_id, status) VALUES (${id}, ${goer.id}, 'going')`;

    const res = await post("/api/v1/event-signups/redeem", { token });
    expect(res.json().data).toMatchObject({ outcome: "interested" });
    const user = await userByEmail(email);
    expect(user!.active).toBe(true);
    expect(await rsvpOf(id, Number(user!.id))).toBe("interested");
    // No join was asked for.
    expect((await admin`SELECT 1 FROM memberships WHERE user_id = ${user!.id}`).length).toBe(0);
  });

  it("signs in and records nothing when open sign-up was switched off", async () => {
    const { id } = await event();
    const email = `${uniq("ny")}@example.test`;
    await signUp(id, email, { joinGroup: true });
    const { token } = mailed(email);
    await admin`UPDATE events SET open_signup = false WHERE id = ${id}`;

    const res = await post("/api/v1/event-signups/redeem", { token });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ outcome: "closed", redirect: `/begivenheder/${id}?tilmelding=closed&velkommen=1` });
    const user = await userByEmail(email);
    expect(user!.active).toBe(true);
    expect(await rsvpOf(id, Number(user!.id))).toBeNull();
    expect((await admin`SELECT 1 FROM memberships WHERE user_id = ${user!.id}`).length).toBe(0);
  });

  it("refuses a signup token no event sign-up minted", async () => {
    const user = await createUser({ name: "Halv", active: false });
    const email = user.email;
    // An open-link signup's token: it sets a password, so this route is not its door.
    const { id } = await event();
    await signUp(id, email);
    const { token } = mailed(email);
    await admin`UPDATE email_tokens SET event_id = NULL WHERE user_id = ${user.id}`;
    expect((await post("/api/v1/event-signups/redeem", { token })).statusCode).toBe(410);
  });

  it("keeps the name a never-activated account already has", async () => {
    // An open-link signup left unfinished: inactive, named by that form.
    const half = await createUser({ name: "Har Navn", active: false });
    const before = await userByEmail(half.email.toLowerCase());
    const { id } = await event();
    await signUp(id, half.email.toLowerCase()); // as "Ny Deltager"
    const { token } = mailed(half.email.toLowerCase());

    expect((await post("/api/v1/event-signups/redeem", { token })).statusCode).toBe(200);
    const after = await userByEmail(half.email.toLowerCase());
    expect(after).toMatchObject({ active: true, first_name: before!.first_name, last_name: before!.last_name });
    expect(after!.first_name).not.toBeNull();
  });

  it("joins only the group the box named — not one the sign-up group was changed to since", async () => {
    const other = await createGroup({ privacyLevel: "public_group", slug: uniq("anden") });
    await createMembership(host.id, other.id, { role: "admin" });
    const { id } = await event({ groupIds: [closed.id, other.id] });
    const email = `${uniq("ny")}@example.test`;
    await signUp(id, email, { joinGroup: true });
    const { token } = mailed(email);
    await admin`UPDATE events SET signup_group_id = ${other.id} WHERE id = ${id}`;

    expect((await post("/api/v1/event-signups/redeem", { token })).json().data.outcome).toBe("going");
    const user = await userByEmail(email);
    expect(await rsvpOf(id, Number(user!.id))).toBe("going");
    expect((await admin`SELECT 1 FROM memberships WHERE user_id = ${user!.id}`).length).toBe(0);
  });

  it("is the only door: /registrations/activate refuses an event sign-up's token, which stays spendable", async () => {
    const { id } = await event();
    const email = `${uniq("ny")}@example.test`;
    await signUp(id, email);
    const { token } = mailed(email);
    const activate = await post("/api/v1/registrations/activate", { token, password: "en lang adgangskode" });
    expect(activate.statusCode).toBe(410);
    expect((await post("/api/v1/event-signups/redeem", { token })).statusCode).toBe(200);
  });
});

describe("an existing account's link", () => {
  it("signs in without activating anything, answers going and lands on the event", async () => {
    const { id } = await event();
    const member = await createUser({ name: "Har Konto" });
    // An older login code is spent by the newer mail, as `POST /login-codes` does.
    await post("/api/v1/login-codes", { email: member.email });
    const older = /^(\d{6})$/m.exec(outbox.to(member.email).at(-1)!.text)![1]!;
    await signUp(id, member.email);
    const { token } = mailed(member.email);
    const [row] = await admin<{ scope: string; expires_at: Date }[]>`
      SELECT scope, expires_at FROM email_tokens WHERE user_id = ${member.id} AND event_id = ${id}`;
    expect(row!.scope).toBe("login");
    expect(new Date(row!.expires_at).getTime() - Date.now()).toBeLessThanOrEqual(15 * 60_000);
    expect((await post("/api/v1/login-codes/redeem", { email: member.email, code: older })).statusCode).toBe(401);

    const res = await post("/api/v1/event-signups/redeem", { token });
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ outcome: "going", redirect: `/begivenheder/${id}?tilmelding=going` });
    expect(await rsvpOf(id, member.id)).toBe("going");
    expect((await post("/api/v1/event-signups/redeem", { token })).statusCode).toBe(410);
  });

  it("lets an account already invited to the group in by its \"bliv medlem\" (OSO-1486)", async () => {
    const { id } = await event();
    const member = await createUser({ name: "Inviteret Konto" });
    await createMembership(member.id, closed.id, { status: "invited" });
    const invite = await createInvite({ groupId: closed.id, invitedById: host.id, email: member.email, userId: member.id });
    await signUp(id, member.email, { joinGroup: true });

    const res = await post("/api/v1/event-signups/redeem", { token: mailed(member.email).token });
    expect(res.json().data).toMatchObject({ outcome: "going" });
    const [row] = await admin<{ status: string }[]>`
      SELECT status FROM memberships WHERE user_id = ${member.id} AND group_id = ${closed.id}`;
    expect(row!.status).toBe("active");
    const [accepted] = await admin<{ accepted_at: Date | null }[]>`SELECT accepted_at FROM invites WHERE id = ${invite.id}`;
    expect(accepted!.accepted_at).not.toBeNull();
  });

  it("refuses a login token no event sign-up minted", async () => {
    const member = await createUser({ name: "Bare Login" });
    const token = await createEmailToken({ userId: member.id, email: member.email, scope: "login" });
    expect((await post("/api/v1/event-signups/redeem", { token })).statusCode).toBe(410);
  });
});

// OSO-1616 #3: see "the body's token is only for a client that sent no Origin"
// in api-v1-auth.test.ts.
describe("the body's token, by an event sign-up's link", () => {
  const redeem = async (headers: Record<string, string>) => {
    const { id } = await event();
    const email = `${uniq("ny")}@example.test`;
    await signUp(id, email);
    return app.inject({
      method: "POST",
      url: "/api/v1/event-signups/redeem",
      headers: { ...CLIENT, "content-type": "application/json", ...headers },
      payload: { token: mailed(email).token },
    });
  };

  it("none for a browser, one for a client with no Origin", async () => {
    expectCookieOnly(await redeem(BROWSER));
    expectBodyToken(await redeem({}));
  });
});

// OSO-1616 #1: an existing account's sign-up mail is a `login` link, and a
// reset or a change spends it. The sign-up it carried is made again.
describe.each(["reset", "change"] as const)("a password %s spends an event sign-up's login link", (how) => {
  it("the link no longer signs in", async () => {
    const user = await createSignedInUser();
    const { id } = await event();
    await signUp(id, user.email);
    const { token } = mailed(user.email);

    await rotatePassword(app, how, user);

    const res = await post("/api/v1/event-signups/redeem", { token });
    expect(res.statusCode, res.body).toBe(410);
    expect(res.cookies.some((c) => c.name === "_t")).toBe(false);
    expect(await rsvpOf(id, user.id)).toBeNull();
  });
});

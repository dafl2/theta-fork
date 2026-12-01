import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { chargeAuthAttempt, resetAuthRateLimits } from "../src/auth/rate-limit.ts";
import { resetConfig } from "../src/config.ts";
import { groupsRepo } from "../src/data/index.ts";
import { buildServer } from "../src/server.ts";
import { admin, closeFactories, createUser, uniq } from "./factories.ts";
import { signIn } from "./groups-factories.ts";
import { BROWSER, createSignedInUser, expectBodyToken, expectCookieOnly, rotatePassword } from "./auth-helpers.ts";
import { installMailOutbox, restoreMailOutbox, type MailOutbox } from "./mail-helpers.ts";

/**
 * THE LAUNCH PAGE, `/opret-faellesskab` — OSO-1499, reworked by OSO-1554,
 * src/routes/v1/group-creation-requests.ts.
 *
 * What these pin: the anonymous form answers the same empty 202 whatever the
 * address and creates nothing but a request and one mail with a code and a
 * link; the code typed back, or the link's button, signs the address in
 * (making, activating or reusing the account) and only then creates the
 * group, with its open invite link; the code has login codes' limits; a
 * signed-in creator gets the group at once; nobody is invited.
 */

const CLIENT = { "x-theta-client": "theta-test/1.0" };
const CONFIRM = /\/opret-faellesskab\/bekraeft\/(\S+)/;
const CODE = /^(\d{6})$/m;

let app: FastifyInstance;
let outbox: MailOutbox;

const post = (url: string, payload: Record<string, unknown>, cookie?: string) =>
  app.inject({
    method: "POST",
    url,
    headers: { ...CLIENT, "content-type": "application/json", ...(cookie ? { cookie } : {}) },
    payload,
  });

const form = (extra: Record<string, unknown> = {}) => ({
  firstName: "Mette",
  lastName: "Hansen",
  groupName: uniq("Familien"),
  groupDescription: "Hele familien.",
  privacyLevel: "secret_group",
  ...extra,
});

const submit = (payload: Record<string, unknown>, cookie?: string) =>
  post("/api/v1/group-creation-requests", payload, cookie);
const redeem = (token: string) => post("/api/v1/group-creation-requests/redeem", { token });
const redeemCode = (email: string, code: string) =>
  post("/api/v1/group-creation-requests/redeem-code", { email, code });
const preview = (token: string) => post("/api/v1/group-creation-requests/preview", { token });

function lastMail(email: string) {
  const mail = outbox.to(email).at(-1);
  expect(mail?.kind).toBe("group_creation_confirm");
  return mail!;
}

function confirmToken(email: string): string {
  const token = CONFIRM.exec(lastMail(email).text)?.[1];
  expect(token).toBeTruthy();
  return token!;
}

function codeFor(email: string): string {
  const code = CODE.exec(lastMail(email).text)?.[1];
  expect(code).toBeTruthy();
  return code!;
}

/** Any six digits but these. */
const wrong = (code: string) => (code === "000000" ? "111111" : "000000");

const groupsNamed = async (name: string) =>
  admin<{ id: string; privacy_level: string; requires_approval: boolean }[]>`
    SELECT id, privacy_level, requires_approval FROM groups WHERE name = ${name}`;

const roleIn = async (groupId: number | string, userId: number | string) =>
  (
    await admin<{ role: string; status: string }[]>`
      SELECT role, status FROM memberships WHERE group_id = ${groupId} AND user_id = ${userId}`
  )[0] ?? null;

const liveLinks = async (groupId: number | string) =>
  admin`SELECT 1 FROM group_invite_links WHERE group_id = ${groupId} AND revoked_at IS NULL`;

const userByEmail = async (email: string) =>
  (
    await admin<
      { id: string; active: boolean; password_hash: string | null; first_name: string | null; last_name: string | null }[]
    >`SELECT id, active, password_hash, first_name, last_name FROM users WHERE lower(email) = ${email.toLowerCase()} AND deleted_at IS NULL`
  )[0];

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  outbox = installMailOutbox();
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

describe("POST /group-creation-requests, anonymous", () => {
  it("answers the same empty 202 for a new, an existing and a never-activated address, and creates nothing", async () => {
    const fresh = `${uniq("ny")}@example.test`;
    const member = await createUser({ name: "Har Konto" });
    const half = await createUser({ name: "Halv Konto", active: false });
    const groupName = uniq("Spejderne");

    const answers = await Promise.all(
      [fresh, member.email.toLowerCase(), half.email.toLowerCase()].map((email) => submit(form({ email, groupName }))),
    );
    expect(answers.map((r) => r.statusCode)).toEqual([202, 202, 202]);
    const strip = (body: string) => body.replace(/"requestId":"[^"]*"/, "");
    expect(new Set(answers.map((r) => strip(r.body))).size).toBe(1);
    expect(answers[0]!.json().data).toBeNull();

    // One mail each, the same kind, a code and a link, and nothing else.
    expect(outbox.all.map((m) => m.kind)).toEqual([
      "group_creation_confirm",
      "group_creation_confirm",
      "group_creation_confirm",
    ]);
    const code = codeFor(fresh);
    expect(lastMail(fresh).subject).not.toContain(code);
    expect(confirmToken(fresh)).toBeTruthy();
    expect(await groupsNamed(groupName)).toEqual([]);
    expect(await userByEmail(fresh)).toBeUndefined();
    expect((await userByEmail(half.email))!.active).toBe(false);
  });

  it("keeps the code hashed, and the address lower-cased", async () => {
    const email = `${uniq("rens")}@example.test`;
    await submit(form({ email: email.toUpperCase() }));
    const code = codeFor(email);
    const [row] = await admin<{ code_hash: string; code_expires_at: Date }[]>`
      SELECT code_hash, code_expires_at FROM group_creation_requests WHERE creator_email = ${email}`;
    expect(row!.code_hash).not.toContain(code);
    const minutes = (row!.code_expires_at.getTime() - Date.now()) / 60_000;
    expect(minutes).toBeGreaterThan(14);
    expect(minutes).toBeLessThanOrEqual(15);
  });

  it("is a 422 for a malformed address, and one asking for the name and the address", async () => {
    const bad = await submit(form({ email: "ikke-en-adresse" }));
    expect(bad.statusCode).toBe(422);

    const missing = await submit(form({ lastName: "  " }));
    expect(missing.statusCode).toBe(422);
    expect(missing.json().error.fields.map((f: { path: string }) => f.path)).toEqual(["lastName", "email"]);
    expect(outbox.all).toHaveLength(0);
  });

  it("refuses the fields the page no longer has", async () => {
    const res = await submit(form({ email: `${uniq("x")}@example.test`, inviteeEmails: ["a@example.test"] }));
    expect(res.statusCode).toBe(422);
  });

  it("lets only the newest mail work: its code over every earlier one, its link over the same group's", async () => {
    const email = `${uniq("igen")}@example.test`;
    const payload = form({ email });
    await submit(payload);
    const [firstToken, firstCode] = [confirmToken(email), codeFor(email)];
    await submit(form({ email, groupName: uniq("Andet") }));
    await submit(payload);
    const [secondToken, secondCode] = [confirmToken(email), codeFor(email)];

    expect((await redeem(firstToken)).statusCode).toBe(410);
    if (firstCode !== secondCode) expect((await redeemCode(email, firstCode)).statusCode).toBe(401);
    expect((await redeemCode(email, secondCode)).statusCode).toBe(200);
    expect((await redeem(secondToken)).statusCode).toBe(410);
  });
});

describe("POST /group-creation-requests/redeem-code", () => {
  it("makes a new address an active, passwordless, named account, signs it in, and creates the group with its link", async () => {
    const email = `${uniq("skaber")}@example.test`;
    const payload = form({ email, firstName: " Anne Kathrine ", lastName: "Jensen", privacyLevel: "private_group" });
    await submit(payload);
    const code = codeFor(email);
    outbox.clear();

    const res = await redeemCode(email.toUpperCase(), code.replace(/(\d{3})/, "$1 "));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.cookies.some((c) => c.name === "_t")).toBe(true);
    const body = res.json().data;

    const user = await userByEmail(email);
    expect(user).toMatchObject({ active: true, password_hash: null, first_name: "Anne Kathrine", last_name: "Jensen" });
    expect(Number(body.user.id)).toBe(Number(user!.id));

    const [group] = await groupsNamed(payload.groupName as string);
    expect(group).toMatchObject({ privacy_level: "private_group", requires_approval: true });
    expect(body.group).toEqual({ id: Number(group!.id), slug: group!.id, name: payload.groupName });
    expect(body.redirect).toBe(`/grupper/${group!.id}/inviter`);
    expect(await roleIn(group!.id, user!.id)).toEqual({ role: "admin", status: "active" });
    expect(await liveLinks(group!.id)).toHaveLength(1);
    // Nobody is invited, and nothing is mailed.
    expect(await admin`SELECT 1 FROM invites WHERE group_id = ${group!.id}`).toHaveLength(0);
    expect(outbox.all).toHaveLength(0);

    // Spending the code spent the link too, and the code is spent.
    expect((await redeemCode(email, code)).statusCode).toBe(401);
    expect(await groupsNamed(payload.groupName as string)).toHaveLength(1);
  });

  it("signs an existing account in without renaming it, and makes an Offentlig group open", async () => {
    const member = await createUser({ name: "Har Navn" });
    const email = member.email.toLowerCase();
    const payload = form({ email, privacyLevel: "public_group" });
    await submit(payload);
    const res = await redeemCode(email, codeFor(email));
    expect(res.statusCode, res.body).toBe(200);
    expect(Number(res.json().data.user.id)).toBe(member.id);
    expect(await userByEmail(email)).toMatchObject({ first_name: "Har", last_name: "Navn" });
    const [group] = await groupsNamed(payload.groupName as string);
    expect(group).toMatchObject({ privacy_level: "public_group", requires_approval: false });
    expect(await roleIn(group!.id, member.id)).toEqual({ role: "admin", status: "active" });
  });

  it("answers every refusal alike: no request, a wrong code, an expired code", async () => {
    const nobody = await redeemCode(`${uniq("ingen")}@example.test`, "123456");
    const email = `${uniq("forkert")}@example.test`;
    await submit(form({ email }));
    const code = codeFor(email);
    const wrongOne = await redeemCode(email, wrong(code));
    await admin`UPDATE group_creation_requests SET code_expires_at = now() - interval '1 second' WHERE creator_email = ${email}`;
    const expired = await redeemCode(email, code);

    const strip = (body: string) => body.replace(/"requestId":"[^"]*"/, "");
    expect([nobody, wrongOne, expired].map((r) => r.statusCode)).toEqual([401, 401, 401]);
    expect(new Set([nobody, wrongOne, expired].map((r) => strip(r.body))).size).toBe(1);
    expect(nobody.json().error.code).toBe("invalidCredentials");
    // An expired code leaves the link working.
    expect((await redeem(confirmToken(email))).statusCode).toBe(200);
  });

  it("spends the code on the fifth wrong guess, and the link still works", async () => {
    const email = `${uniq("gaet")}@example.test`;
    const payload = form({ email });
    await submit(payload);
    const code = codeFor(email);
    for (let i = 0; i < 5; i++) expect((await redeemCode(email, wrong(code))).statusCode).toBe(401);
    expect((await redeemCode(email, code)).statusCode).toBe(401);
    expect(await groupsNamed(payload.groupName as string)).toEqual([]);

    expect((await redeem(confirmToken(email))).statusCode).toBe(200);
  });

  it("refuses codes for an address after ten wrong in a day, a new request's too", async () => {
    const email = `${uniq("loft")}@example.test`;
    await submit(form({ email }));
    for (let i = 0; i < 5; i++) await redeemCode(email, wrong(codeFor(email)));
    await submit(form({ email }));
    for (let i = 0; i < 5; i++) await redeemCode(email, wrong(codeFor(email)));
    await submit(form({ email }));
    resetAuthRateLimits();
    expect((await redeemCode(email, codeFor(email))).statusCode).toBe(401);

    // A day later the window has rolled.
    await admin`UPDATE group_creation_requests SET created_at = now() - interval '25 hours' WHERE creator_email = ${email} AND failed_attempts > 0`;
    expect((await redeemCode(email, codeFor(email))).statusCode).toBe(200);
  });
});

describe("POST /group-creation-requests/redeem", () => {
  it("signs the creator in, creates the group with its link, lands on its share view, once", async () => {
    const email = `${uniq("link")}@example.test`;
    const payload = form({ email });
    await submit(payload);
    const token = confirmToken(email);
    const code = codeFor(email);

    const res = await redeem(token);
    expect(res.statusCode, res.body).toBe(200);
    const body = res.json().data;
    const [group] = await groupsNamed(payload.groupName as string);
    expect(body.redirect).toBe(`/grupper/${group!.id}/inviter`);
    expect(body.group.slug).toBe(group!.id);
    expect(await liveLinks(group!.id)).toHaveLength(1);

    expect((await redeem(token)).statusCode).toBe(410);
    expect((await redeemCode(email, code)).statusCode).toBe(401);
    expect(await groupsNamed(payload.groupName as string)).toHaveLength(1);
  });

  it("activates a never-activated account and names it", async () => {
    const half = await createUser({ name: null, active: false });
    const email = half.email.toLowerCase();
    await submit(form({ email, firstName: "Karen", lastName: "Blixen" }));
    expect((await redeem(confirmToken(email))).statusCode).toBe(200);
    expect(await userByEmail(email)).toMatchObject({ active: true, first_name: "Karen", last_name: "Blixen" });
  });

  it("answers 410 for an expired link and an unknown one, and creates nothing", async () => {
    const email = `${uniq("sent")}@example.test`;
    const payload = form({ email });
    await submit(payload);
    const token = confirmToken(email);
    await admin`UPDATE group_creation_requests SET expires_at = now() - interval '1 second' WHERE creator_email = ${email}`;

    expect((await redeem(token)).statusCode).toBe(410);
    expect((await redeem(`${token}x`)).statusCode).toBe(410);
    expect(await groupsNamed(payload.groupName as string)).toEqual([]);
    expect(await userByEmail(email)).toBeUndefined();
  });

  it("gives the request back when the group cannot be created, so pressing again works", async () => {
    // A review account is refused when it creates: the second transaction fails after the first spent the link.
    const reviewer = await createUser({ name: "Anmelder" });
    await admin`UPDATE users SET review_account = true WHERE id = ${reviewer.id}`;
    const email = reviewer.email.toLowerCase();
    const payload = form({ email });
    await submit(payload);
    const token = confirmToken(email);

    const failed = await redeem(token);
    expect(failed.statusCode).toBeGreaterThanOrEqual(400);
    expect(failed.statusCode).not.toBe(410);
    expect(await groupsNamed(payload.groupName as string)).toEqual([]);
    const [row] = await admin<{ confirmed_at: Date | null }[]>`
      SELECT confirmed_at FROM group_creation_requests WHERE creator_email = ${email}`;
    expect(row!.confirmed_at).toBeNull();

    await admin`UPDATE users SET review_account = false WHERE id = ${reviewer.id}`;
    const again = await redeem(token);
    expect(again.statusCode, again.body).toBe(200);
    expect(await groupsNamed(payload.groupName as string)).toHaveLength(1);
  });
});

describe("POST /group-creation-requests, signed in", () => {
  it("creates the group with its link at once, with no mail and no stored request", async () => {
    const creator = await createUser({ name: "Logget Ind" });
    const cookie = await signIn(creator.id);
    const payload = form({ firstName: "Ignoreret", lastName: "Ignoreret", email: "ignoreret@example.test" });

    const res = await submit(payload, cookie);
    expect(res.statusCode, res.body).toBe(202);
    const [group] = await groupsNamed(payload.groupName as string);
    expect(res.json().data).toEqual({ group: { id: Number(group!.id), slug: group!.id, name: payload.groupName } });
    expect(await roleIn(group!.id, creator.id)).toEqual({ role: "admin", status: "active" });
    expect(await liveLinks(group!.id)).toHaveLength(1);
    expect(outbox.all).toHaveLength(0);
    expect(await admin`SELECT 1 FROM group_creation_requests WHERE group_name = ${payload.groupName as string}`).toHaveLength(0);
  });

  it("makes one group for a retried submit with the same Idempotency-Key", async () => {
    const creator = await createUser({ name: "Dobbeltklik" });
    const cookie = await signIn(creator.id);
    const payload = form();
    const key = `${uniq("noegle")}-fast`;
    const again = () =>
      app.inject({
        method: "POST",
        url: "/api/v1/group-creation-requests",
        headers: { ...CLIENT, "content-type": "application/json", cookie, "idempotency-key": key },
        payload,
      });
    const first = await again();
    const second = await again();
    expect(second.json().data).toEqual(first.json().data);
    expect(await groupsNamed(payload.groupName as string)).toHaveLength(1);
  });
});

describe("POST /group-creation-requests/preview", () => {
  it("shows the group without spending the link, then 410 once it is spent", async () => {
    const email = `${uniq("kig")}@example.test`;
    const payload = form({ email, privacyLevel: "public_group" });
    await submit(payload);
    const token = confirmToken(email);

    const shown = await preview(token);
    expect(shown.statusCode, shown.body).toBe(200);
    expect(shown.json().data).toEqual({
      groupName: payload.groupName,
      groupDescription: "Hele familien.",
      privacyLevel: "public_group",
    });
    expect(await groupsNamed(payload.groupName as string)).toEqual([]);

    expect((await redeem(token)).statusCode).toBe(200);
    expect((await preview(token)).statusCode).toBe(410);
    expect((await preview("ikke-et-token")).statusCode).toBe(410);
  });
});

describe("the groupCreation rate limit", () => {
  // Off in the suite; read per call by `chargeAuthAttempt`.
  beforeAll(() => {
    process.env.RATE_LIMIT_ENABLED = "1";
    resetConfig();
  });
  afterAll(() => {
    delete process.env.RATE_LIMIT_ENABLED;
    resetConfig();
  });

  it("lets 200 creators behind one address through in an hour, and refuses the 201st", () => {
    const venue = { ip: "198.51.100.7", socket: { remoteAddress: "198.51.100.7" }, viewer: { id: null } } as unknown as Parameters<
      typeof chargeAuthAttempt
    >[0];
    for (let i = 0; i < 200; i++) chargeAuthAttempt(venue, "groupCreation", `deltager${i}@example.test`);
    expect(() => chargeAuthAttempt(venue, "groupCreation", "en-for-meget@example.test")).toThrow();
  });

  it("lets 200 creators behind one address type their codes, or look at and press their links, in an hour", () => {
    const venue = { ip: "198.51.100.8", socket: { remoteAddress: "198.51.100.8" }, viewer: { id: null } } as unknown as Parameters<
      typeof chargeAuthAttempt
    >[0];
    for (let i = 0; i < 400; i++) chargeAuthAttempt(venue, "groupCreationConfirm", `deltager-${i % 200}@example.test`);
    expect(() => chargeAuthAttempt(venue, "groupCreationConfirm", "en-for-meget@example.test")).toThrow();
  });

  it("caps one creator address at 5 an hour", async () => {
    const email = `${uniq("igen")}@example.test`;
    const codes: number[] = [];
    for (let i = 0; i < 6; i++) codes.push((await submit(form({ email }))).statusCode);
    expect(codes).toEqual([202, 202, 202, 202, 202, 429]);
  });
});

// OSO-1616 #3: see "the body's token is only for a client that sent no Origin"
// in api-v1-auth.test.ts.
describe("the body's token, by a group creation's link and code", () => {
  const confirm = async (by: "link" | "code", headers: Record<string, string>) => {
    const email = `${uniq("skaber")}@example.test`;
    await submit(form({ email }));
    return app.inject({
      method: "POST",
      url: `/api/v1/group-creation-requests/${by === "link" ? "redeem" : "redeem-code"}`,
      headers: { ...CLIENT, "content-type": "application/json", ...headers },
      payload: by === "link" ? { token: confirmToken(email) } : { email, code: codeFor(email) },
    });
  };

  it.each(["link", "code"] as const)("by %s: none for a browser, one for a client with no Origin", async (by) => {
    expectCookieOnly(await confirm(by, BROWSER));
    expectBodyToken(await confirm(by, {}));
  });
});

/**
 * OSO-1616 #1. For an existing account the launch page's mail is a sign-in
 * link and code, on a table of its own keyed by address: a reset or a change
 * spends those as it spends the account's email tokens.
 */
describe.each(["reset", "change"] as const)("a password %s spends the account's group-creation mails", (how) => {
  it.each(["link", "code"] as const)("the %s no longer signs in or makes the group", async (by) => {
    // Mixed case on the account: the request is stored lowercased, and the
    // two must still meet.
    const user = await createSignedInUser({ email: `${uniq("Blandet")}@Example.TEST` });
    const email = user.email.toLowerCase();
    expect(email).not.toBe(user.email);
    const payload = form({ email });
    await submit(payload);
    const token = confirmToken(email);
    const code = codeFor(email);
    const stranger = `${uniq("anden")}@example.test`;
    await submit(form({ email: stranger }));
    const strangersToken = confirmToken(stranger);

    await rotatePassword(app, how, user);

    const res = by === "link" ? await redeem(token) : await redeemCode(email, code);
    // The refusal a spent or expired one gets.
    expect(res.statusCode, res.body).toBe(by === "link" ? 410 : 401);
    expect(res.cookies.some((c) => c.name === "_t")).toBe(false);
    expect(await groupsNamed(payload.groupName as string)).toHaveLength(0);
    // Another address's request is not this account's to spend.
    expect((await redeem(strangersToken)).statusCode).toBe(200);
  });
});

/**
 * OSO-1616 #1. A redeem signs in first and makes the group second; when the
 * second half fails it gives the request back. Not when a reset spent the
 * account's requests in between: that would bring back a link from before it.
 */
describe("a redeem that fails after a password reset", () => {
  it("does not give the request back", async () => {
    const user = await createSignedInUser();
    const email = user.email.toLowerCase();
    await submit(form({ email }));
    const token = confirmToken(email);

    const creating = vi.spyOn(groupsRepo, "createGroup").mockImplementation(async () => {
      await rotatePassword(app, "reset", user);
      throw new Error("the group could not be made");
    });
    try {
      expect((await redeem(token)).statusCode).toBe(500);
      expect(creating).toHaveBeenCalledTimes(1);
    } finally {
      creating.mockRestore();
    }
    expect((await redeem(token)).statusCode).toBe(410);
  });

  it("still gives it back when nothing spent it in between", async () => {
    const email = `${uniq("igen")}@example.test`;
    const payload = form({ email });
    await submit(payload);
    const token = confirmToken(email);
    const creating = vi.spyOn(groupsRepo, "createGroup").mockRejectedValueOnce(new Error("the group could not be made"));
    try {
      expect((await redeem(token)).statusCode).toBe(500);
    } finally {
      creating.mockRestore();
    }
    expect((await redeem(token)).statusCode, "the button works again").toBe(200);
    expect(await groupsNamed(payload.groupName as string)).toHaveLength(1);
  });
});

import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetAuthRateLimits } from "../src/auth/rate-limit.ts";
import { hashToken } from "../src/auth/tokens.ts";
import { resetConfig } from "../src/config.ts";
import { mintEmailToken } from "../src/modules/auth/tokens.ts";
import { buildServer } from "../src/server.ts";
import { admin, closeFactories, createUser, uniq } from "./factories.ts";
import { installMailOutbox, restoreMailOutbox, type MailOutbox } from "./mail-helpers.ts";

/**
 * THE EXPIRED ACTIVATION LINK — OSO-1237.
 *
 * A TV2 member's open-link signup ran out of its 48 hours unanswered, and the
 * account was stranded: inactive, so sign-in refused it, and a password reset
 * says nothing to an inactive account on purpose. What this file holds:
 *
 *  1. THE PAGE CAN ASK FIRST, without spending the link — a mail scanner opening
 *     it must not burn it.
 *  2. THE LINK ITSELF CAN MAIL A NEW ONE — only for an unused signup link on an
 *     account still waiting, and only to the inbox the old one went to.
 *  3. NEITHER TELLS A STRANGER ANYTHING: every link the activation route would
 *     not know is the same `410`, byte for byte.
 */

let app: FastifyInstance;
let outbox: MailOutbox;
const CLIENT = { "x-theta-client": "theta-test/1.0" };
const PASSWORD = "et-langt-nok-kodeord";

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  outbox = installMailOutbox();
});

beforeEach(() => {
  outbox.clear();
  resetAuthRateLimits();
});

afterAll(async () => {
  restoreMailOutbox();
  await app.close();
  await closeFactories();
});

const post = (url: string, payload: object) =>
  app.inject({ method: "POST", url: `/api/v1/registrations/${url}`, headers: CLIENT, payload });
const status = (token: string) => post("activation-status", { token });
const resend = (token: string) => post("activation-resend", { token });
const activate = (token: string) => post("activate", { token, password: PASSWORD });

/** The request id is per-request; everything else must match byte for byte. */
const strip = (b: string) => b.replace(/"requestId":"[^"]*"/, '"requestId":"*"');

const linkIn = (text: string) => text.match(/\/login\/opret-konto\/([\w.]+)/)![1]!;

/** An open-link signup's account — inactive, no password — and one signup link for it. */
async function signup(
  opts: {
    active?: boolean;
    expired?: boolean;
    spent?: boolean;
    eventId?: number | null;
    scope?: "signup" | "password_reset";
    name?: { first: string; last: string };
    deleted?: boolean;
  } = {},
) {
  const email = `${uniq("aktiver")}@example.test`;
  const user = await createUser({
    email,
    active: opts.active ?? false,
    passwordHash: null,
    passwordAlgorithm: null,
    deletedAt: opts.deleted ? new Date() : null,
  });
  const token = mintEmailToken();
  await admin`
    INSERT INTO email_tokens
      (user_id, email, token_hash, scope, expires_at, confirmed_at, event_id, first_name, last_name)
    VALUES (
      ${user.id}, ${email}, ${hashToken(token)}, ${opts.scope ?? "signup"},
      ${opts.expired ? admin`now() - interval '1 hour'` : admin`now() + interval '47 hours'`},
      ${opts.spent ? admin`now()` : null},
      ${opts.eventId ?? null}, ${opts.name?.first ?? null}, ${opts.name?.last ?? null})`;
  return { user, email, token };
}

describe("POST /registrations/activation-status", () => {
  it("answers usable, and asking does not spend the link", async () => {
    const { token } = await signup();
    for (let i = 0; i < 2; i++) {
      const res = await status(token);
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toEqual({ status: "usable" });
    }
    expect((await activate(token)).statusCode).toBe(200);
  });

  it("answers expired for an unused link out of time on an account still waiting", async () => {
    const { token } = await signup({ expired: true });
    expect((await status(token)).json().data).toEqual({ status: "expired" });
  });

  it("answers spent for a used link, and for any link of an account that is already active", async () => {
    for (const opts of [{ spent: true }, { active: true, expired: true }, { active: true }]) {
      const { token } = await signup(opts);
      expect((await status(token)).json().data).toEqual({ status: "spent" });
    }
  });

  it("is one 410 for every link the activation route would not know, malformed or not", async () => {
    const [evt] = await admin<{ id: number }[]>`
      INSERT INTO events (author_id, title, starts_at, is_private)
      VALUES (${(await createUser()).id}, ${uniq("begivenhed")}, now() + interval '3 days', false)
      RETURNING id`;
    const unknowable = [
      mintEmailToken(),
      "ikke et token!",
      (await signup({ expired: true, eventId: Number(evt!.id) })).token,
      (await signup({ scope: "password_reset" })).token,
      (await signup({ deleted: true })).token,
    ];
    const answers = await Promise.all(unknowable.map(status));
    expect(answers.map((r) => r.statusCode)).toEqual([410, 410, 410, 410, 410]);
    expect(new Set(answers.map((r) => strip(r.body))).size).toBe(1);
    // And the activation route's own refusal, which this one mirrors.
    expect(strip((await activate(unknowable[0]!)).body)).toBe(strip(answers[0]!.body));
  });
});

describe("POST /registrations/activation-resend", () => {
  it("mails a new link to the old link's address; the new one activates, the old one stays dead", async () => {
    const { user, email, token } = await signup({ expired: true, name: { first: "Tove", last: "Tv" } });

    const res = await resend(token);
    expect(res.statusCode).toBe(202);
    expect(res.json().data).toBeNull();

    const mail = outbox.to(email);
    expect(outbox.all).toHaveLength(1);
    expect(mail).toHaveLength(1);
    expect(mail[0]!.kind).toBe("group_link_activation");
    const fresh = linkIn(mail[0]!.text);
    expect(fresh).not.toBe(token);

    expect((await status(fresh)).json().data).toEqual({ status: "usable" });
    // Still expired, not "spent": opened later, the old mail offers a new link again.
    expect((await status(token)).json().data).toEqual({ status: "expired" });
    expect((await activate(token)).statusCode).toBe(410);

    expect((await activate(fresh)).statusCode).toBe(200);
    const [row] = await admin<{ active: boolean; first_name: string | null; last_name: string | null }[]>`
      SELECT active, first_name, last_name FROM users WHERE id = ${user.id}`;
    // The old link's name went on to the new one, and activation gave it to the nameless account.
    expect(row).toEqual({ active: true, first_name: "Tove", last_name: "Tv" });

    expect((await status(token)).json().data).toEqual({ status: "spent" });
    outbox.clear();
    expect((await resend(token)).statusCode).toBe(410);
    expect(outbox.all).toHaveLength(0);
  });

  it("carries a same-site ?next onto the new link, and drops any other", async () => {
    // A Messenger claim's activation mail (OSO-1016) lands on its claim page;
    // the token does not hold that, only the old link's URL did.
    const cases: [string, string | null][] = [
      ["/invitationer/messenger/abc", "/invitationer/messenger/abc"],
      ["https://evil.example/x", null],
      ["//evil.example/x", null],
      ["/\\evil.example", null],
    ];
    for (const [next, carried] of cases) {
      const { email, token } = await signup({ expired: true });
      expect((await post("activation-resend", { token, next })).statusCode).toBe(202);
      const text = outbox.to(email)[0]!.text;
      const link = text.match(/\S*\/login\/opret-konto\/\S+/)![0];
      expect(new URL(link).searchParams.get("next")).toBe(carried);
    }
  });

  it("takes no address from the caller", async () => {
    const { token } = await signup({ expired: true });
    const res = await post("activation-resend", { token, email: "angriber@example.test" });
    expect(res.statusCode).toBe(422);
    expect(outbox.all).toHaveLength(0);
  });

  it("keeps one live link however often it is pressed: the newest mail is the one that works", async () => {
    const { user, email, token } = await signup({ expired: true });
    expect((await resend(token)).statusCode).toBe(202);
    expect((await resend(token)).statusCode).toBe(202);
    const [first, second] = outbox.to(email).map((m) => linkIn(m.text));

    const [live] = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM email_tokens
       WHERE user_id = ${user.id} AND scope = 'signup'
         AND confirmed_at IS NULL AND expires_at > now()`;
    expect(live!.n).toBe(1);
    expect((await status(first!)).json().data).toEqual({ status: "expired" });
    expect((await activate(first!)).statusCode).toBe(410);
    expect((await activate(second!)).statusCode).toBe(200);
  });

  it("keeps one live link when two presses race", async () => {
    for (let round = 0; round < 5; round++) {
      const { user, token } = await signup({ expired: true });
      const answers = await Promise.all([resend(token), resend(token), resend(token)]);
      expect(answers.map((r) => r.statusCode)).toEqual([202, 202, 202]);
      const [live] = await admin<{ n: number }[]>`
        SELECT count(*)::int AS n FROM email_tokens
         WHERE user_id = ${user.id} AND scope = 'signup'
           AND confirmed_at IS NULL AND expires_at > now()`;
      expect(live!.n).toBe(1);
    }
  });

  it("refuses an active account, a used link, an unknown, a malformed and an event sign-up's link alike", async () => {
    const [evt] = await admin<{ id: number }[]>`
      INSERT INTO events (author_id, title, starts_at, is_private)
      VALUES (${(await createUser()).id}, ${uniq("begivenhed")}, now() + interval '3 days', false)
      RETURNING id`;
    const refused = [
      (await signup({ active: true, expired: true })).token,
      (await signup({ spent: true })).token,
      mintEmailToken(),
      "ikke et token!",
      (await signup({ expired: true, eventId: Number(evt!.id) })).token,
    ];
    const answers = [];
    for (const token of refused) answers.push(await resend(token));
    expect(answers.map((r) => r.statusCode)).toEqual([410, 410, 410, 410, 410]);
    expect(new Set(answers.map((r) => strip(r.body))).size).toBe(1);
    expect(outbox.all).toHaveLength(0);
  });

  describe("rate limited", () => {
    // Off in the suite; read per call by `chargeAuthAttempt`, as test/api-v1-auth.test.ts does.
    beforeAll(() => {
      process.env.RATE_LIMIT_ENABLED = "1";
      resetConfig();
    });
    afterAll(() => {
      delete process.env.RATE_LIMIT_ENABLED;
      resetConfig();
    });

    it("caps one link at 5 mails an hour", async () => {
      const { email, token } = await signup({ expired: true });
      const codes: number[] = [];
      for (let i = 0; i < 6; i++) codes.push((await resend(token)).statusCode);
      expect(codes).toEqual([202, 202, 202, 202, 202, 429]);
      expect(outbox.to(email)).toHaveLength(5);
    });
  });
});

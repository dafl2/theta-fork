import { createHash, randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey, type JWK } from "jose";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../src/config.ts";
import { notificationsRepo, withData } from "../src/data/index.ts";
import { applyVerificationRules } from "../src/modules/interop/verification/rules.ts";
import { disableProvider, enableProvider } from "../src/modules/interop/admin.ts";
import { encryptSecret } from "../src/modules/interop/secrets.ts";
import { signPayload } from "../src/modules/interop/signature.ts";
import { clearProviderCaches, safeReturnTo } from "../src/modules/interop/verification/flow.ts";
import { buildServer } from "../src/server.ts";
import { as, createInvite, createSignedInUser, signIn, type Session } from "./auth-helpers.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";

/**
 * External verification (contracts §6, task T3): Theta as an OIDC client of a
 * verification provider, the provider's signed events, `/me/verifications`,
 * and the badge beside an author's name.
 *
 * The provider is mocked at the `fetch` boundary: discovery, a JWKS with a
 * key generated here, and a token endpoint that checks the client secret, the
 * redirect URI and the PKCE verifier against the challenge the start route
 * sent — then answers with an ID token signed here (jose), carrying the nonce
 * the start route asked for.
 */

const FRONTEND = "https://theta.example.test";
const ISSUER = "https://idp.example.test/oidc";
const CLIENT_ID = "theta-test";
const CLIENT_SECRET = "s3cret-client";
const HOOK_SECRET = "s3cret-hook";
const SOURCE = "https://idp.example.test";

const saved = { interop: process.env.THETA_INTEROP, frontend: process.env.FRONTEND_URL };

let app: FastifyInstance;
let slug: string;
let providerId: number;
let national: SeededGroup;
let chapter: SeededGroup;
let plain: SeededGroup;
let signingKey: CryptoKey;
let publicJwk: JWK;

/** What the mocked token endpoint answers, by code. */
const issued = new Map<string, { challenge: string; idToken: string }>();

const metadata = {
  issuer: ISSUER,
  authorization_endpoint: `${ISSUER}/auth`,
  token_endpoint: `${ISSUER}/token`,
  jwks_uri: `${ISSUER}/jwks`,
};

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

async function fakeProvider(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = String(input instanceof Request ? input.url : input);
  if (url === `${ISSUER}/.well-known/openid-configuration`) return json(metadata);
  if (url === metadata.jwks_uri) return json({ keys: [publicJwk] });
  if (url === metadata.token_endpoint) {
    const headers = new Headers(init?.headers);
    const expected = `Basic ${Buffer.from(`${CLIENT_ID}:${CLIENT_SECRET}`).toString("base64")}`;
    if (headers.get("authorization") !== expected) return json({ error: "invalid_client" }, 401);
    const form = new URLSearchParams(String(init?.body));
    const grant = issued.get(form.get("code") ?? "");
    if (!grant || form.get("redirect_uri") !== `${FRONTEND}/api/v1/me/verifications/${slug}/callback`) {
      return json({ error: "invalid_grant" }, 400);
    }
    const challenge = createHash("sha256").update(form.get("code_verifier") ?? "").digest("base64url");
    if (challenge !== grant.challenge) return json({ error: "invalid_grant" }, 400);
    issued.delete(form.get("code")!);
    return json({ access_token: "at", token_type: "Bearer", id_token: grant.idToken });
  }
  throw new Error(`unexpected fetch ${url}`);
}

async function idToken(claims: Record<string, unknown>, overrides: { nonce?: string; aud?: string; iss?: string } = {}) {
  return new SignJWT({ ...claims, nonce: overrides.nonce })
    .setProtectedHeader({ alg: "RS256", kid: "k-test" })
    .setIssuer(overrides.iss ?? ISSUER)
    .setAudience(overrides.aud ?? CLIENT_ID)
    .setSubject(String(claims.sub))
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(signingKey);
}

const member = (sub: string, kode = "hjoerring") => ({
  sub,
  name: "Mette Lund",
  email: "mette@example.test",
  dn_medlem: true,
  medlemsnummer: sub.replace(/^m-/, ""),
  medlemsstatus: "aktiv",
  lokalafdeling: { kode, navn: `Chapter ${kode}`, kommunekode: "0751" },
  tillidshverv: [],
  theta_badge: "NF-medlem",
});

/** Start a flow; returns the authorize URL's parameters. */
async function start(session: Session, query = `returnTo=${encodeURIComponent(`/grupper/${chapter.id}`)}`) {
  const res = await as(app, session, {
    method: "GET",
    url: `/api/v1/me/verifications/${slug}/start?${query}`,
  });
  expect(res.statusCode, res.body).toBe(302);
  const location = new URL(res.headers.location as string);
  expect(location.origin + location.pathname).toBe(metadata.authorization_endpoint);
  return location.searchParams;
}

/** Have the provider issue a code for this flow, with these claims. */
async function code(params: URLSearchParams, claims: Record<string, unknown>, overrides = {}) {
  const value = uniq("code");
  issued.set(value, {
    challenge: params.get("code_challenge")!,
    idToken: await idToken(claims, { nonce: params.get("nonce")!, ...overrides }),
  });
  return value;
}

async function callback(session: Session | null, query: Record<string, string>) {
  return as(app, session, {
    method: "GET",
    url: `/api/v1/me/verifications/${slug}/callback?${new URLSearchParams(query)}`,
  });
}

async function verificationRow(userId: number) {
  const rows = await admin<{ external_sub: string; claims: Record<string, unknown>; revoked_at: Date | null }[]>`
    SELECT external_sub, claims, revoked_at FROM user_verifications WHERE user_id = ${userId}`;
  return rows[0] ?? null;
}

async function membershipOf(userId: number, groupId: number) {
  const rows = await admin<{ status: string; source: string | null }[]>`
    SELECT status, source FROM memberships WHERE user_id = ${userId} AND group_id = ${groupId}`;
  return rows[0] ?? null;
}

beforeAll(async () => {
  process.env.THETA_INTEROP = "1";
  process.env.FRONTEND_URL = FRONTEND;
  resetConfig();
  clearProviderCaches();
  vi.stubGlobal("fetch", vi.fn(fakeProvider));

  const pair = await generateKeyPair("RS256");
  signingKey = pair.privateKey;
  publicJwk = { ...(await exportJWK(pair.publicKey)), kid: "k-test", alg: "RS256", use: "sig" };

  app = await buildServer();
  slug = uniq("nf");
  const rows = await admin<{ id: string }[]>`
    INSERT INTO verification_providers (slug, name, short_name, issuer, client_id, client_secret_enc,
                                        scopes, badge_claim, verify_label, signup_label, webhook_secret_enc)
    VALUES (${slug}, 'Naturforeningen', 'NF', ${ISSUER}, ${CLIENT_ID}, ${encryptSecret(CLIENT_SECRET)},
            'openid profile email nf_medlemskab', 'theta_badge', 'Bekræft NF-medlemskab',
            'Bliv medlem af NF', ${encryptSecret(HOOK_SECRET)})
    RETURNING id`;
  providerId = Number(rows[0]!.id);

  national = await createGroup({ name: "Naturforeningen" });
  chapter = await createGroup({ name: "NF Hjørring", parentId: national.id });
  plain = await createGroup({ name: "Strikkeklubben" });
  await admin`
    INSERT INTO group_verification_rules (group_id, provider_id, kind, claim_path, equals) VALUES
      (${national.id}, ${providerId}, 'require', 'dn_medlem', 'true'::jsonb),
      (${national.id}, ${providerId}, 'auto_join', 'dn_medlem', 'true'::jsonb),
      (${chapter.id}, ${providerId}, 'require', 'dn_medlem', 'true'::jsonb),
      (${chapter.id}, ${providerId}, 'auto_join', 'lokalafdeling.kode', '"hjoerring"'::jsonb)`;
});

afterAll(async () => {
  vi.unstubAllGlobals();
  clearProviderCaches();
  await app.close();
  // Assigning `undefined` would store the string "undefined" for the next file.
  for (const [key, value] of [["THETA_INTEROP", saved.interop], ["FRONTEND_URL", saved.frontend]] as const) {
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
  resetConfig();
  await closeFactories();
});

describe("returnTo", () => {
  it("keeps a path on this Theta and turns everything else into /", () => {
    expect(safeReturnTo("/grupper/12?tab=om#x")).toBe("/grupper/12?tab=om#x");
    for (const hostile of [
      "https://evil.example/x",
      "//evil.example/x",
      "/\\evil.example/x",
      "/\t/evil.example/x",
      "/.//evil.example/x",
      "\\\\evil.example",
      "javascript:alert(1)",
      "",
      undefined,
    ]) {
      expect(safeReturnTo(hostile), String(hostile)).toBe("/");
    }
    expect(safeReturnTo(`${FRONTEND}/grupper/1`)).toBe("/grupper/1");
  });
});

describe("the flow: start → provider → callback", () => {
  let person: SeededUser;
  let session: Session;

  beforeAll(async () => {
    person = await createSignedInUser({ name: "Mette Lund" });
    session = await signIn(app, person.email);
  });

  it("sends a signed-in person to the provider with PKCE, a nonce and the registered redirect URI", async () => {
    const params = await start(session);
    expect(params.get("response_type")).toBe("code");
    expect(params.get("client_id")).toBe(CLIENT_ID);
    expect(params.get("redirect_uri")).toBe(`${FRONTEND}/api/v1/me/verifications/${slug}/callback`);
    expect(params.get("scope")).toBe("openid profile email nf_medlemskab");
    expect(params.get("code_challenge_method")).toBe("S256");
    expect(params.get("code_challenge")).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(params.get("nonce")).toBeTruthy();
    expect(params.get("state")).toBeTruthy();
    expect(params.has("screen_hint")).toBe(false);
    // The provider may fill in its login or sign-up form with the person's address.
    expect(params.get("login_hint")).toBe(person.email);

    const signup = await start(session, "signup=1");
    expect(signup.get("screen_hint")).toBe("signup");
  });

  it("sends a signed-out person to /login, back to where they were", async () => {
    const res = await as(app, null, {
      method: "GET",
      url: `/api/v1/me/verifications/${slug}/start?returnTo=${encodeURIComponent("/grupper/7")}`,
    });
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toBe(`/login?redirect=${encodeURIComponent("/grupper/7")}`);
  });

  it("an unknown provider is a 404", async () => {
    const res = await as(app, session, { method: "GET", url: `/api/v1/me/verifications/nope/start` });
    expect(res.statusCode).toBe(404);
  });

  it("stores the verification, runs the rules and returns with ?verificeret", async () => {
    const params = await start(session);
    const res = await callback(session, {
      code: await code(params, member("m-207754")),
      state: params.get("state")!,
      iss: ISSUER,
    });
    expect(res.statusCode, res.body).toBe(302);
    const back = new URL(res.headers.location as string);
    expect(back.origin + back.pathname).toBe(`${FRONTEND}/grupper/${chapter.id}`);
    expect(back.searchParams.get("verificeret")).toBe(slug);
    expect(back.searchParams.get("meldtInd")!.split(",").map(Number).sort()).toEqual(
      [national.id, chapter.id].sort((a, b) => a - b),
    );

    const row = await verificationRow(person.id);
    expect(row?.external_sub).toBe("m-207754");
    expect(row?.revoked_at).toBeNull();
    expect(row?.claims).toMatchObject({ dn_medlem: true, lokalafdeling: { kode: "hjoerring" }, theta_badge: "NF-medlem" });
    expect(row?.claims).not.toHaveProperty("nonce");
    expect(row?.claims).not.toHaveProperty("aud");
    expect(await membershipOf(person.id, chapter.id)).toEqual({ status: "active", source: "verification" });
    expect(await membershipOf(person.id, national.id)).toEqual({ status: "active", source: "verification" });
  });

  it("GET /me/verifications lists it with the badge and the groups it made", async () => {
    const res = await as(app, session, { method: "GET", url: "/api/v1/me/verifications" });
    expect(res.statusCode, res.body).toBe(200);
    const [item, ...rest] = res.json().data;
    expect(rest).toEqual([]);
    expect(item.provider).toEqual({ slug, name: "Naturforeningen", shortName: "NF" });
    expect(item.badge).toBe("NF-medlem");
    expect(item.claims.medlemsnummer).toBe("207754");
    expect(item.groups.map((g: { id: number }) => g.id).sort()).toEqual([national.id, chapter.id].sort((a, b) => a - b));
    expect(Date.parse(item.verifiedAt)).not.toBeNaN();
  });

  it("refuses a state that is not ours, or another person's, with 400", async () => {
    const params = await start(session);
    const forged = `${params.get("state")!.split(".")[0]}.k1.${"A".repeat(43)}`;
    for (const state of [forged, "garbage", ""]) {
      const res = await callback(session, { code: "x", state });
      expect(res.statusCode, state).toBe(400);
    }
    const other = await createSignedInUser();
    const res = await callback(await signIn(app, other.email), { code: "x", state: params.get("state")! });
    expect(res.statusCode).toBe(400);
    const signedOut = await callback(null, { code: "x", state: params.get("state")! });
    expect(signedOut.statusCode).toBe(400);
  });

  it("goes back with ?verificeringsfejl when the person cancels, or the token is not for us", async () => {
    let params = await start(session);
    let res = await callback(session, { error: "access_denied", state: params.get("state")! });
    expect(new URL(res.headers.location as string).searchParams.get("verificeringsfejl")).toBe("afbrudt");

    for (const bad of [{ nonce: "wrong" }, { aud: "someone-else" }, { iss: "https://evil.example" }]) {
      params = await start(session);
      const value = uniq("code");
      issued.set(value, {
        challenge: params.get("code_challenge")!,
        idToken: await idToken(member("m-207754"), { nonce: params.get("nonce")!, ...bad }),
      });
      res = await callback(session, { code: value, state: params.get("state")! });
      expect(res.statusCode).toBe(302);
      expect(new URL(res.headers.location as string).searchParams.get("verificeringsfejl"), JSON.stringify(bad)).toBe(
        "mislykkedes",
      );
    }

    // A code issued for one flow is no good with another flow's state (PKCE).
    const first = await start(session);
    const second = await start(session);
    res = await callback(session, { code: await code(first, member("m-207754")), state: second.get("state")! });
    expect(new URL(res.headers.location as string).searchParams.get("verificeringsfejl")).toBe("mislykkedes");

    // A provider that names a different issuer on the redirect (RFC 9207).
    params = await start(session);
    res = await callback(session, { code: "x", state: params.get("state")!, iss: "https://evil.example" });
    expect(new URL(res.headers.location as string).searchParams.get("verificeringsfejl")).toBe("mislykkedes");
  });

  it("refuses a membership already linked to somebody else, but takes over a revoked link", async () => {
    const other = await createSignedInUser();
    const otherSession = await signIn(app, other.email);
    let params = await start(otherSession);
    let res = await callback(otherSession, { code: await code(params, member("m-207754")), state: params.get("state")! });
    expect(new URL(res.headers.location as string).searchParams.get("verificeringsfejl")).toBe("optaget");
    expect(await verificationRow(other.id)).toBeNull();

    await admin`UPDATE user_verifications SET revoked_at = now() WHERE user_id = ${person.id}`;
    params = await start(otherSession);
    res = await callback(otherSession, { code: await code(params, member("m-207754")), state: params.get("state")! });
    expect(new URL(res.headers.location as string).searchParams.get("verificeret")).toBe(slug);
    expect((await verificationRow(other.id))?.external_sub).toBe("m-207754");
    expect(await verificationRow(person.id)).toBeNull();

    // Back to how the rest of the file expects it.
    await admin`DELETE FROM user_verifications WHERE user_id = ${other.id}`;
    params = await start(session);
    res = await callback(session, { code: await code(params, member("m-207754")), state: params.get("state")! });
    expect(new URL(res.headers.location as string).searchParams.get("verificeret")).toBe(slug);
  });
});

describe("inbound events: POST /hooks/verification/{slug}", () => {
  let person: SeededUser;

  function event(
    type: string,
    subject: string,
    data: unknown,
    id = randomUUID(),
    opts: { time?: Date; source?: string } = {},
  ) {
    return JSON.stringify({
      specversion: "1.0",
      id,
      source: opts.source ?? SOURCE,
      type,
      time: (opts.time ?? new Date()).toISOString(),
      datacontenttype: "application/json",
      subject,
      data,
    });
  }

  async function deliver(body: string, signature = signPayload(HOOK_SECRET, body), path = slug) {
    return app.inject({
      method: "POST",
      url: `/hooks/verification/${path}`,
      headers: { "content-type": "application/cloudevents+json; charset=utf-8", "x-signature": signature },
      payload: body,
    });
  }

  beforeAll(async () => {
    person = await createSignedInUser({ name: "Ole Kristensen" });
    await admin`
      INSERT INTO user_verifications (user_id, provider_id, external_sub, claims)
      VALUES (${person.id}, ${providerId}, 'm-105102', ${admin.json(member("m-105102", "viborg") as never)})`;
    await createMembership(person.id, plain.id);
  });

  it("a valid member.updated stores the claims and runs the rules", async () => {
    const res = await deliver(event("dk.nf.member.updated", "m-105102", { ...member("m-105102"), theta_badge: "Formand · NF Hjørring" }));
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, outcome: "applied" });
    expect((await verificationRow(person.id))?.claims.theta_badge).toBe("Formand · NF Hjørring");
    expect(await membershipOf(person.id, chapter.id)).toEqual({ status: "active", source: "verification" });
    expect(await membershipOf(person.id, national.id)).toEqual({ status: "active", source: "verification" });
  });

  it("a replay of the same id has no effect", async () => {
    const id = randomUUID();
    const first = await deliver(event("dk.nf.member.updated", "m-105102", member("m-105102"), id));
    expect(first.json()).toMatchObject({ outcome: "applied" });
    const replay = await deliver(
      event("dk.nf.member.updated", "m-105102", { ...member("m-105102"), theta_badge: "Replayed" }, id),
    );
    expect(replay.statusCode).toBe(200);
    expect(replay.json()).toMatchObject({ ok: true, outcome: "duplicate" });
    expect((await verificationRow(person.id))?.claims.theta_badge).toBe("NF-medlem");
  });

  it("refuses a bad, missing or expired signature with 401", async () => {
    const body = event("dk.nf.member.updated", "m-105102", { ...member("m-105102"), theta_badge: "Forged" });
    expect((await deliver(body, signPayload("wrong-secret", body))).statusCode).toBe(401);
    expect((await deliver(body, "")).statusCode).toBe(401);
    const old = Math.floor(Date.now() / 1000) - 301;
    expect((await deliver(body, signPayload(HOOK_SECRET, body, old))).statusCode).toBe(401);
    // Signed over different bytes than were sent.
    expect((await deliver(body, signPayload(HOOK_SECRET, `${body} `))).statusCode).toBe(401);
    expect((await verificationRow(person.id))?.claims.theta_badge).toBe("NF-medlem");
  });

  it("an unknown provider is a 404; a signed non-event is a 400", async () => {
    const body = event("dk.nf.member.updated", "m-105102", member("m-105102"));
    expect((await deliver(body, signPayload(HOOK_SECRET, body), "nope")).statusCode).toBe(404);
    expect((await deliver("{}", signPayload(HOOK_SECRET, "{}"))).statusCode).toBe(400);
  });

  it("an event for nobody Theta knows is acknowledged and ignored", async () => {
    const res = await deliver(event("dk.nf.member.created", "m-999999", member("m-999999")));
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, outcome: "unknownSubject" });
  });

  it("dedupes on the provider, not on the source the body declares", async () => {
    const id = randomUUID();
    expect((await deliver(event("dk.nf.member.updated", "m-105102", member("m-105102"), id))).json()).toMatchObject({
      outcome: "applied",
    });
    const again = await deliver(
      event("dk.nf.member.updated", "m-105102", { ...member("m-105102"), theta_badge: "Other source" }, id, {
        source: "https://somewhere-else.example",
      }),
    );
    expect(again.json()).toMatchObject({ outcome: "duplicate" });
    expect((await verificationRow(person.id))?.claims.theta_badge).toBe("NF-medlem");
  });

  it("member.deleted takes the verification memberships away and leaves the manual one", async () => {
    const res = await deliver(
      event("dk.nf.member.deleted", "m-105102", {
        ...member("m-105102"),
        dn_medlem: false,
        medlemsstatus: "udmeldt",
        theta_badge: "Tidligere NF-medlem",
      }),
    );
    expect(res.json()).toMatchObject({ outcome: "applied" });
    expect((res.json().left as string[]).map(Number).sort()).toEqual([national.id, chapter.id].sort((a, b) => a - b));
    expect(await membershipOf(person.id, chapter.id)).toBeNull();
    expect(await membershipOf(person.id, national.id)).toBeNull();
    expect(await membershipOf(person.id, plain.id)).toEqual({ status: "active", source: null });
    expect((await verificationRow(person.id))?.claims.dn_medlem).toBe(false);
  });

  it("drops an event older than the claims it would replace: deleted@t2, then a retried updated@t1", async () => {
    const t1 = new Date(Date.now() + 60_000);
    const t2 = new Date(Date.now() + 120_000);
    const deleted = await deliver(
      event("dk.nf.member.deleted", "m-105102", { ...member("m-105102"), dn_medlem: false }, randomUUID(), { time: t2 }),
    );
    expect(deleted.json()).toMatchObject({ outcome: "applied" });
    const late = await deliver(event("dk.nf.member.updated", "m-105102", member("m-105102"), randomUUID(), { time: t1 }));
    expect(late.statusCode).toBe(200);
    expect(late.json()).toMatchObject({ ok: true, outcome: "stale" });
    expect((await verificationRow(person.id))?.claims.dn_medlem).toBe(false);
    expect(await membershipOf(person.id, chapter.id)).toBeNull();
    expect(await membershipOf(person.id, national.id)).toBeNull();
  });
});

describe("DELETE /me/verifications/{slug}", () => {
  it("revokes, takes the verification memberships away, and is a 404 the second time", async () => {
    const person = await createSignedInUser();
    const session = await signIn(app, person.email);
    await admin`
      INSERT INTO user_verifications (user_id, provider_id, external_sub, claims)
      VALUES (${person.id}, ${providerId}, ${uniq("m")}, ${admin.json(member("m-1") as never)})`;
    await admin`INSERT INTO memberships (user_id, group_id, status, role, source)
                VALUES (${person.id}, ${chapter.id}, 'active', 'member', 'verification')`;
    await createMembership(person.id, plain.id);

    const res = await as(app, session, { method: "DELETE", url: `/api/v1/me/verifications/${slug}` });
    expect(res.statusCode, res.body).toBe(204);
    expect((await verificationRow(person.id))?.revoked_at).not.toBeNull();
    expect(await membershipOf(person.id, chapter.id)).toBeNull();
    expect(await membershipOf(person.id, plain.id)).toEqual({ status: "active", source: null });

    const again = await as(app, session, { method: "DELETE", url: `/api/v1/me/verifications/${slug}` });
    expect(again.statusCode).toBe(404);
    const list = await as(app, session, { method: "GET", url: "/api/v1/me/verifications" });
    expect(list.json().data).toEqual([]);
  });
});

describe("the badge beside an author's name", () => {
  it("shows on posts and comments in a group with a rule, not elsewhere, and on the profile", async () => {
    const author = await createSignedInUser({ name: "Jens Møller" });
    await admin`
      INSERT INTO user_verifications (user_id, provider_id, external_sub, claims)
      VALUES (${author.id}, ${providerId}, ${uniq("m")},
              ${admin.json({ ...member("m-2"), theta_badge: "Formand · NF Hjørring" } as never)})`;
    await createMembership(author.id, chapter.id);
    await createMembership(author.id, plain.id);
    const reader = await createSignedInUser();
    await createMembership(reader.id, chapter.id);
    await createMembership(reader.id, plain.id);
    const session = await signIn(app, reader.email);

    const post = await createPost({ groupId: chapter.id, authorId: author.id, bodyRaw: "Høring om vindmøller" });
    await createPost({ groupId: chapter.id, authorId: author.id, bodyRaw: "Enig!", parentId: post });
    await createPost({ groupId: plain.id, authorId: author.id, bodyRaw: "Strik" });

    const badge = { text: "Formand · NF Hjørring", provider: { slug, shortName: "NF" } };
    const feed = await as(app, session, { method: "GET", url: `/api/v1/groups/${chapter.id}/posts` });
    expect(feed.statusCode, feed.body).toBe(200);
    const card = feed.json().data.find((c: { id: number }) => c.id === post);
    expect(card.authorBadge).toEqual(badge);
    expect(card.comments[0].authorBadge).toEqual(badge);

    const thread = await as(app, session, { method: "GET", url: `/api/v1/posts/${post}/comments` });
    expect(thread.statusCode, thread.body).toBe(200);
    expect(thread.json().data[0].authorBadge).toEqual(badge);

    const elsewhere = await as(app, session, { method: "GET", url: `/api/v1/groups/${plain.id}/posts` });
    expect(elsewhere.json().data[0].authorBadge).toBeNull();

    const profile = await as(app, session, { method: "GET", url: `/api/v1/users/${author.id}` });
    expect(profile.json().data.verificationBadges).toEqual([badge]);

    const stranger = await as(app, session, { method: "GET", url: `/api/v1/users/${reader.id}` });
    expect(stranger.json().data.verificationBadges).toEqual([]);
  });
});

describe("the callback under pressure", () => {
  it("answers a state that is not ours with a Danish page, not raw JSON", async () => {
    const person = await createSignedInUser();
    const res = await callback(await signIn(app, person.email), { code: "x", state: "garbage" });
    expect(res.statusCode).toBe(400);
    expect(res.headers["content-type"]).toMatch(/^text\/html/);
    expect(res.body).toContain("Bekræftelsen kunne ikke gennemføres");
  });

  it("survives the provider's event arriving while the callback runs the rules", async () => {
    const person = await createSignedInUser();
    const session = await signIn(app, person.email);
    const sub = uniq("m-race");
    // Already linked once, so the event finds the person.
    await admin`
      INSERT INTO user_verifications (user_id, provider_id, external_sub, claims)
      VALUES (${person.id}, ${providerId}, ${sub}, ${admin.json({ sub, dn_medlem: false } as never)})`;
    for (let round = 0; round < 3; round++) {
      await admin`DELETE FROM memberships WHERE user_id = ${person.id}`;
      const params = await start(session);
      const value = await code(params, member(sub));
      const body = JSON.stringify({
        specversion: "1.0", id: randomUUID(), source: SOURCE, type: "dk.nf.member.created",
        time: new Date(Date.now() - 1000).toISOString(), datacontenttype: "application/json",
        subject: sub, data: member(sub),
      });
      const [cb, hook] = await Promise.all([
        callback(session, { code: value, state: params.get("state")! }),
        app.inject({
          method: "POST",
          url: `/hooks/verification/${slug}`,
          headers: { "content-type": "application/cloudevents+json", "x-signature": signPayload(HOOK_SECRET, body) },
          payload: body,
        }),
      ]);
      expect(cb.statusCode, cb.body).toBe(302);
      expect(new URL(cb.headers.location as string).searchParams.get("verificeret")).toBe(slug);
      expect(hook.statusCode, hook.body).toBe(200);
      expect(await membershipOf(person.id, chapter.id)).toEqual({ status: "active", source: "verification" });
      expect(await membershipOf(person.id, national.id)).toEqual({ status: "active", source: "verification" });
    }
  });
});

describe("GET /verification-providers", () => {
  it("lists the providers' public face and nothing secret", async () => {
    const res = await as(app, null, { method: "GET", url: "/api/v1/verification-providers" });
    expect(res.statusCode).toBe(200);
    const mine = res.json().data.find((p: { slug: string }) => p.slug === slug);
    expect(mine).toEqual({
      slug,
      name: "Naturforeningen",
      shortName: "NF",
      verifyLabel: "Bekræft NF-medlemskab",
      signupLabel: "Bliv medlem af NF",
    });
  });
});

describe("a disabled provider (interop-admin disable provider)", () => {
  let person: SeededUser;
  let session: Session;

  function hookEvent(subject: string) {
    const body = JSON.stringify({
      specversion: "1.0",
      id: randomUUID(),
      source: SOURCE,
      type: "dk.nf.member.updated",
      time: new Date().toISOString(),
      subject,
      data: member(subject),
    });
    return app.inject({
      method: "POST",
      url: `/hooks/verification/${slug}`,
      headers: { "content-type": "application/cloudevents+json; charset=utf-8", "x-signature": signPayload(HOOK_SECRET, body) },
      payload: body,
    });
  }

  const listed = async () =>
    ((await as(app, null, { method: "GET", url: "/api/v1/verification-providers" })).json().data as { slug: string }[])
      .some((p) => p.slug === slug);

  beforeAll(async () => {
    person = await createSignedInUser({ name: "Bent Juul" });
    session = await signIn(app, person.email);
  });

  it("is not listed, starts nothing, takes no callback or event — and enable restores each", async () => {
    // A flow started while the provider was on, finished after it was switched off.
    const params = await start(session);
    const code_ = await code(params, member("m-300300"));
    const returnTo = `${FRONTEND}/grupper/${chapter.id}`;

    await notificationsRepo.withSystemData((ctx) => disableProvider(ctx, slug));
    try {
      expect(await listed()).toBe(false);

      const started = await as(app, session, {
        method: "GET",
        url: `/api/v1/me/verifications/${slug}/start?returnTo=${encodeURIComponent(`/grupper/${chapter.id}`)}`,
      });
      expect(started.statusCode).toBe(302);
      expect(started.headers.location).toBe(`${returnTo}?verificeringsfejl=mislykkedes`);

      const back = await callback(session, { code: code_, state: params.get("state")!, iss: ISSUER });
      expect(back.statusCode).toBe(302);
      expect(back.headers.location).toBe(`${returnTo}?verificeringsfejl=mislykkedes`);
      expect(await verificationRow(person.id)).toBeNull();
      expect(await membershipOf(person.id, chapter.id)).toBeNull();

      expect((await hookEvent("m-300300")).statusCode).toBe(404);
    } finally {
      await notificationsRepo.withSystemData((ctx) => enableProvider(ctx, slug));
    }

    expect(await listed()).toBe(true);
    const again = await start(session);
    const res = await callback(session, { code: await code(again, member("m-300300")), state: again.get("state")!, iss: ISSUER });
    expect(new URL(res.headers.location as string).searchParams.get("verificeret")).toBe(slug);
    expect(await membershipOf(person.id, chapter.id)).toEqual({ status: "active", source: "verification" });
    const hooked = await hookEvent("m-300300");
    expect(hooked.statusCode, hooked.body).toBe(200);
  });

  it("keeps what Theta already knows: the verification, its memberships and the require rule", async () => {
    await notificationsRepo.withSystemData((ctx) => disableProvider(ctx, slug));
    try {
      expect(await verificationRow(person.id)).toMatchObject({ external_sub: "m-300300", revoked_at: null });
      expect(await membershipOf(person.id, chapter.id)).toEqual({ status: "active", source: "verification" });
      const mine = await as(app, session, { method: "GET", url: "/api/v1/me/verifications" });
      expect(mine.json().data.map((v: { provider: { slug: string } }) => v.provider.slug)).toContain(slug);

      // The group still requires it, so it is closed to new members meanwhile.
      const outsider = await createSignedInUser({ name: "Uden Bekræftelse" });
      const join = await as(app, await signIn(app, outsider.email), {
        method: "PUT",
        url: `/api/v1/groups/${chapter.id}/membership`,
        payload: {},
      });
      expect(join.statusCode).toBe(403);
      expect(join.json().error.code).toBe("verificationRequired");
    } finally {
      await notificationsRepo.withSystemData((ctx) => enableProvider(ctx, slug));
    }
  });
});

describe("an invited person on the group page (OSO-1353)", () => {
  it("joins straight in: no verification, no approval, no questions", async () => {
    const gated = await createGroup({ name: uniq("Kraever"), privacyLevel: "private_group" });
    await admin`
      UPDATE groups SET requires_approval = true,
             application_questions = ${JSON.stringify(["Hvorfor?"])}::jsonb
       WHERE id = ${gated.id}`;
    await admin`
      INSERT INTO group_verification_rules (group_id, provider_id, kind, claim_path, equals)
      VALUES (${gated.id}, ${providerId}, 'require', 'dn_medlem', 'true'::jsonb)`;
    const put = async (who: SeededUser) =>
      as(app, await signIn(app, who.email), {
        method: "PUT",
        url: `/api/v1/groups/${gated.id}/membership`,
        payload: {},
      });

    const outsider = await createSignedInUser({ name: uniq("Udenfor") });
    expect((await put(outsider)).json().error.code).toBe("verificationRequired");

    const inviter = await createSignedInUser({ name: uniq("Inviterer") });
    const guest = await createSignedInUser({ name: uniq("Gaest") });
    await createMembership(guest.id, gated.id, { status: "invited" });
    const invite = await createInvite({ groupId: gated.id, invitedById: inviter.id, email: guest.email, userId: guest.id });
    const page = await as(app, await signIn(app, guest.email), { method: "GET", url: `/api/v1/groups/${gated.id}` });
    expect(page.json().data.viewerMembership.status).toBe("invited");

    const joined = await put(guest);
    expect(joined.statusCode, joined.body).toBe(201);
    expect(joined.json().data.status).toBe("active");
    expect(await membershipOf(guest.id, gated.id)).toMatchObject({ status: "active" });
    const [spent] = await admin<{ accepted_at: Date | null }[]>`SELECT accepted_at FROM invites WHERE id = ${invite.id}`;
    expect(spent!.accepted_at).not.toBeNull();
    const [told] = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications
       WHERE user_id = ${inviter.id} AND notification_type = 1006
         AND (data->>'group_id')::bigint = ${gated.id}`;
    expect(told!.n).toBe(1);
  });

  it("an `invited` row with no invitation (a revoked open link) applies as anybody does", async () => {
    const gated = await createGroup({ name: uniq("Lukket"), privacyLevel: "private_group" });
    await admin`
      UPDATE groups SET requires_approval = true,
             application_questions = ${JSON.stringify(["Hvorfor?"])}::jsonb
       WHERE id = ${gated.id}`;
    const left = await createSignedInUser({ name: uniq("Tilbage") });
    await createMembership(left.id, gated.id, { status: "invited" });
    const session = await signIn(app, left.email);
    const page = await as(app, session, { method: "GET", url: `/api/v1/groups/${gated.id}` });
    expect(page.json().data.viewerMembership).toBeNull();
    expect(page.json().data.can.join).toBe(true);

    const bare = await as(app, session, { method: "PUT", url: `/api/v1/groups/${gated.id}/membership`, payload: {} });
    expect(bare.statusCode).toBe(422);
    const applied = await as(app, session, {
      method: "PUT",
      url: `/api/v1/groups/${gated.id}/membership`,
      payload: { applicationAnswers: { "Hvorfor?": "Fordi" } },
    });
    expect(applied.statusCode, applied.body).toBe(201);
    expect(applied.json().data.status).toBe("pending");
  });
});

describe("with THETA_INTEROP off", () => {
  it("the routes and the hook do not exist", async () => {
    process.env.THETA_INTEROP = "0";
    resetConfig();
    const off = await buildServer();
    try {
      const person = await createSignedInUser();
      const session = await signIn(off, person.email);
      for (const url of [
        "/api/v1/verification-providers",
        "/api/v1/me/verifications",
        `/api/v1/me/verifications/${slug}/start`,
      ]) {
        const res = await as(off, session, { method: "GET", url });
        expect(res.statusCode, url).toBe(404);
      }
      // Not registered at all; a POST to it is whatever an unrouted root POST is.
      expect(off.hasRoute({ method: "POST", url: "/hooks/verification/:slug" })).toBe(false);
      expect(app.hasRoute({ method: "POST", url: "/hooks/verification/:slug" })).toBe(true);
    } finally {
      await off.close();
      process.env.THETA_INTEROP = "1";
      resetConfig();
    }
  });
});

/**
 * OSO-1452 (P15): a members-only sub-group admits only its parent's members,
 * and the verification rules run inside the MitID callback, where a refusal
 * would roll the verification itself back. So they join ancestors first, and
 * skip — never fail on — a members-only group whose parent they are not in.
 */
describe("verification rules over a members-only sub-group (P15)", () => {
  async function verified(claims: Record<string, unknown>): Promise<SeededUser> {
    const person = await createSignedInUser({ name: uniq("Verificeret") });
    await admin`
      INSERT INTO user_verifications (user_id, provider_id, external_sub, claims)
      VALUES (${person.id}, ${providerId}, ${uniq("sub")}, ${admin.json(claims as never)})`;
    return person;
  }

  it("joins the parent, then the members-only sub-group, in one run", async () => {
    const root = await createGroup({ name: uniq("Landsforening") });
    const local = await createGroup({ name: uniq("Lokalafdeling"), parentId: root.id, audience: "members_only" });
    await admin`
      INSERT INTO group_verification_rules (group_id, provider_id, kind, claim_path, equals) VALUES
        (${root.id}, ${providerId}, 'auto_join', 'p15_medlem', 'true'::jsonb),
        (${local.id}, ${providerId}, 'auto_join', 'p15_medlem', 'true'::jsonb)`;
    const person = await verified({ p15_medlem: true });

    const outcome = await withData({ id: person.id, isStaff: false }, (ctx) => applyVerificationRules(ctx, person.id));
    expect(new Set(outcome.joined)).toEqual(new Set([String(root.id), String(local.id)]));
    expect(await membershipOf(person.id, root.id)).toEqual({ status: "active", source: "verification" });
    expect(await membershipOf(person.id, local.id)).toEqual({ status: "active", source: "verification" });
  });

  it("skips a members-only sub-group whose parent they are not in, and still commits", async () => {
    const root = await createGroup({ name: uniq("Landsforening") });
    const local = await createGroup({ name: uniq("Lokalafdeling"), parentId: root.id, audience: "members_only" });
    await admin`
      INSERT INTO group_verification_rules (group_id, provider_id, kind, claim_path, equals) VALUES
        (${local.id}, ${providerId}, 'auto_join', 'p15_kun_lokal', 'true'::jsonb)`;
    const person = await verified({ p15_kun_lokal: true });

    const outcome = await withData({ id: person.id, isStaff: false }, (ctx) => applyVerificationRules(ctx, person.id));
    expect(outcome.joined).toEqual([]);
    expect(await membershipOf(person.id, local.id)).toBeNull();
  });
});

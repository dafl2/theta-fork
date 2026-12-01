import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../src/config.ts";
import { withData } from "../src/data/index.ts";
import { applyVerificationRules, claimAt, jsonEqual } from "../src/modules/interop/verification/rules.ts";
import { onMembershipChanged } from "../src/modules/interop/verification/membership-changed.ts";
import { buildServer } from "../src/server.ts";
import { as, createSignedInUser, signIn, type Session } from "./auth-helpers.ts";
import { admin, closeFactories, createGroup, createMembership, uniq, type SeededGroup, type SeededUser } from "./factories.ts";

/**
 * The group rules over external verification (contracts §6, task T3):
 * `applyVerificationRules` joins and removes `source = 'verification'`
 * memberships and never touches a manual one; a `require` rule gates
 * `PUT /groups/{ref}/membership` with `403 verificationRequired`; the group
 * says what it requires (`joinRequirement`).
 *
 * The hook T4 fills is mocked here so the test can see each change reported.
 */
vi.mock("../src/modules/interop/verification/membership-changed.ts", () => ({
  onMembershipChanged: vi.fn(async () => {}),
}));

const saved = { interop: process.env.THETA_INTEROP };

let app: FastifyInstance;
let providerId: number;
let providerSlug: string;
let national: SeededGroup;
let hjoerring: SeededGroup;
let aarhus: SeededGroup;
let viborg: SeededGroup;
let third: SeededGroup;

async function rule(group: SeededGroup, kind: "require" | "auto_join", claimPath: string, equals: unknown) {
  await admin`
    INSERT INTO group_verification_rules (group_id, provider_id, kind, claim_path, equals)
    VALUES (${group.id}, ${providerId}, ${kind}, ${claimPath}, ${admin.json(equals as never)})`;
}

async function verify(userId: number, claims: Record<string, unknown>, sub = uniq("m")) {
  await admin`
    INSERT INTO user_verifications (user_id, provider_id, external_sub, claims)
    VALUES (${userId}, ${providerId}, ${sub}, ${admin.json(claims as never)})
    ON CONFLICT (user_id, provider_id) DO UPDATE SET claims = EXCLUDED.claims, revoked_at = NULL`;
}

async function setClaims(userId: number, claims: Record<string, unknown>) {
  await admin`UPDATE user_verifications SET claims = ${admin.json(claims as never)}
              WHERE user_id = ${userId} AND provider_id = ${providerId}`;
}

async function memberships(userId: number) {
  const rows = await admin<{ group_id: string; status: string; source: string | null; role: string }[]>`
    SELECT group_id, status, source, role FROM memberships WHERE user_id = ${userId} ORDER BY group_id`;
  return new Map(rows.map((r) => [Number(r.group_id), r]));
}

const run = (userId: number) =>
  withData({ id: userId, isStaff: false }, (ctx) => applyVerificationRules(ctx, userId));

const ids = (...groups: SeededGroup[]) => groups.map((g) => g.id).sort((a, b) => a - b).map(String);
/**
 * The order the rules run in since OSO-1452 (P15): ANCESTORS FIRST, so a
 * members-only sub-group can be joined after its parent in the same run. The
 * national group is top-level, its chapters below it; pass them that way.
 */
const treeOrder = (...groups: SeededGroup[]) => groups.map((g) => String(g.id));

const hjoerringMember = {
  sub: "m-104233",
  dn_medlem: true,
  medlemsstatus: "aktiv",
  lokalafdeling: { kode: "hjoerring", navn: "DN Hjørring", kommunekode: "0860" },
  theta_badge: "Formand · DN Hjørring",
};

beforeAll(async () => {
  process.env.THETA_INTEROP = "1";
  resetConfig();
  app = await buildServer();

  providerSlug = uniq("dnx");
  const rows = await admin<{ id: string }[]>`
    INSERT INTO verification_providers (slug, name, short_name, issuer, client_id,
                                        client_secret_enc, scopes, badge_claim, verify_label, signup_label)
    VALUES (${providerSlug}, 'Naturforeningen', 'NF', 'https://idp.example.test/oidc', 'theta',
            'k1.unused', 'openid', 'theta_badge', 'Bekræft NF-medlemskab', 'Bliv medlem af NF')
    RETURNING id`;
  providerId = Number(rows[0]!.id);

  national = await createGroup({ name: "Naturforeningen" });
  hjoerring = await createGroup({ name: "NF Hjørring", parentId: national.id });
  aarhus = await createGroup({ name: "NF Aarhus", parentId: national.id });
  viborg = await createGroup({ name: "NF Viborg", parentId: national.id });
  third = await createGroup({ name: "Fuglevennerne" });

  for (const g of [national, hjoerring, aarhus, viborg]) await rule(g, "require", "dn_medlem", true);
  await rule(national, "auto_join", "dn_medlem", true);
  await rule(hjoerring, "auto_join", "lokalafdeling.kode", "hjoerring");
  await rule(aarhus, "auto_join", "lokalafdeling.kode", "aarhus");
  await rule(viborg, "auto_join", "lokalafdeling.kode", "viborg");
});

afterAll(async () => {
  await app.close();
  // Assigning `undefined` would store the string "undefined" for the next file.
  if (saved.interop === undefined) delete process.env.THETA_INTEROP;
  else process.env.THETA_INTEROP = saved.interop;
  resetConfig();
  await closeFactories();
});

beforeEach(() => {
  vi.mocked(onMembershipChanged).mockClear();
});

describe("claim paths and JSON equality", () => {
  it("reads a dot path and compares JSON values whatever the key order", () => {
    expect(claimAt(hjoerringMember, "lokalafdeling.kode")).toBe("hjoerring");
    expect(claimAt(hjoerringMember, "lokalafdeling.nope")).toBeUndefined();
    expect(claimAt(hjoerringMember, "dn_medlem.x")).toBeUndefined();
    expect(jsonEqual({ a: 1, b: [1, { c: 2 }] }, { b: [1, { c: 2 }], a: 1 })).toBe(true);
    expect(jsonEqual(true, "true")).toBe(false);
    expect(jsonEqual(undefined, null)).toBe(false);
    expect(jsonEqual([1, 2], { 0: 1, 1: 2 })).toBe(false);
  });
});

describe("applyVerificationRules", () => {
  let person: SeededUser;

  beforeAll(async () => {
    person = await createSignedInUser({ name: "Jens Møller" });
    // Manual memberships: a group without rules, and a DN group whose rules
    // the person does not meet by verification (joined by hand).
    await createMembership(person.id, third.id);
    await createMembership(person.id, viborg.id);
    await verify(person.id, hjoerringMember);
  });

  it("joins the chapter and the national group, as verification memberships", async () => {
    const outcome = await run(person.id);
    expect(outcome).toEqual({ joined: treeOrder(national, hjoerring), left: [] });

    const rows = await memberships(person.id);
    expect(rows.get(national.id)).toMatchObject({ status: "active", source: "verification", role: "member" });
    expect(rows.get(hjoerring.id)).toMatchObject({ status: "active", source: "verification" });
    expect(rows.get(aarhus.id)).toBeUndefined();
    expect(rows.get(third.id)).toMatchObject({ status: "active", source: null });
    expect(rows.get(viborg.id)).toMatchObject({ status: "active", source: null });

    expect(vi.mocked(onMembershipChanged).mock.calls.map((c) => c[1])).toEqual([
      { groupId: national.id, userId: person.id, change: "joined", source: "verification" },
      { groupId: hjoerring.id, userId: person.id, change: "joined", source: "verification" },
    ]);
  });

  it("is idempotent", async () => {
    expect(await run(person.id)).toEqual({ joined: [], left: [] });
    expect(onMembershipChanged).not.toHaveBeenCalled();
  });

  it("moves the person when their chapter changes, and leaves manual memberships alone", async () => {
    await setClaims(person.id, { ...hjoerringMember, lokalafdeling: { kode: "aarhus", navn: "DN Aarhus" } });
    expect(await run(person.id)).toEqual({ joined: ids(aarhus), left: ids(hjoerring) });

    const rows = await memberships(person.id);
    expect(rows.get(hjoerring.id)).toBeUndefined();
    expect(rows.get(aarhus.id)).toMatchObject({ status: "active", source: "verification" });
    expect(rows.get(national.id)).toMatchObject({ status: "active", source: "verification" });
    expect(rows.get(third.id)).toMatchObject({ status: "active", source: null });
    expect(rows.get(viborg.id)).toMatchObject({ status: "active", source: null });
    expect(vi.mocked(onMembershipChanged).mock.calls.map((c) => [c[1].groupId, c[1].change])).toEqual([
      [aarhus.id, "joined"],
      [hjoerring.id, "left"],
    ]);
  });

  it("takes every verification membership away when the claims stop meeting `require`", async () => {
    await setClaims(person.id, { ...hjoerringMember, dn_medlem: false, lokalafdeling: { kode: "aarhus" } });
    expect(await run(person.id)).toEqual({ joined: [], left: treeOrder(national, aarhus) });
    const rows = await memberships(person.id);
    expect([...rows.keys()].sort()).toEqual([third.id, viborg.id].sort((a, b) => a - b));
  });

  it("takes them away when the verification is revoked", async () => {
    await setClaims(person.id, hjoerringMember);
    expect((await run(person.id)).joined).toEqual(treeOrder(national, hjoerring));
    await admin`UPDATE user_verifications SET revoked_at = now() WHERE user_id = ${person.id}`;
    expect(await run(person.id)).toEqual({ joined: [], left: treeOrder(national, hjoerring) });
    await admin`UPDATE user_verifications SET revoked_at = NULL WHERE user_id = ${person.id}`;
  });

  it("does not undo a moderator's decision, and admits a pending application", async () => {
    const other = await createSignedInUser();
    await createMembership(other.id, hjoerring.id, { status: "banned" });
    await createMembership(other.id, national.id, { status: "pending" });
    await verify(other.id, hjoerringMember);

    expect(await run(other.id)).toEqual({ joined: ids(national), left: [] });
    const rows = await memberships(other.id);
    expect(rows.get(hjoerring.id)).toMatchObject({ status: "banned", source: null });
    expect(rows.get(national.id)).toMatchObject({ status: "active", source: "verification" });
  });

  it("must run as the person", async () => {
    const other = await createSignedInUser();
    await expect(
      withData({ id: other.id, isStaff: false }, (ctx) => applyVerificationRules(ctx, person.id)),
    ).rejects.toThrow(/as the person/);
  });
});

describe("require: PUT /groups/{ref}/membership and joinRequirement", () => {
  let stranger: SeededUser;
  let strangerSession: Session;
  let verified: SeededUser;
  let verifiedSession: Session;

  beforeAll(async () => {
    stranger = await createSignedInUser({ name: "Anders Berg" });
    strangerSession = await signIn(app, stranger.email);
    verified = await createSignedInUser({ name: "Sofie Dahl" });
    verifiedSession = await signIn(app, verified.email);
    await verify(verified.id, { ...hjoerringMember, lokalafdeling: { kode: "koebenhavn" } });
  });

  it("refuses an unverified joiner with 403 verificationRequired and the provider's labels", async () => {
    const res = await as(app, strangerSession, {
      method: "PUT",
      url: `/api/v1/groups/${hjoerring.id}/membership`,
      payload: {},
    });
    expect(res.statusCode, res.body).toBe(403);
    const error = res.json().error;
    expect(error.code).toBe("verificationRequired");
    expect(error.message).toBe("Gruppen kræver medlemskab af Naturforeningen.");
    expect(error.provider).toEqual({
      slug: providerSlug,
      name: "Naturforeningen",
      verifyLabel: "Bekræft NF-medlemskab",
      signupLabel: "Bliv medlem af NF",
    });
    expect((await memberships(stranger.id)).get(hjoerring.id)).toBeUndefined();
  });

  it("lets a verified member join by hand, as a manual membership", async () => {
    const res = await as(app, verifiedSession, {
      method: "PUT",
      url: `/api/v1/groups/${hjoerring.id}/membership`,
      payload: {},
    });
    expect(res.statusCode, res.body).toBe(201);
    expect((await memberships(verified.id)).get(hjoerring.id)).toMatchObject({ status: "active", source: null });
  });

  it("does not ask a group without rules", async () => {
    const res = await as(app, strangerSession, {
      method: "PUT",
      url: `/api/v1/groups/${third.id}/membership`,
      payload: {},
    });
    expect(res.statusCode, res.body).toBe(201);
  });

  it("does not re-examine an existing member", async () => {
    const legacy = await createSignedInUser();
    await createMembership(legacy.id, aarhus.id);
    const res = await as(app, await signIn(app, legacy.email), {
      method: "PUT",
      url: `/api/v1/groups/${aarhus.id}/membership`,
      payload: {},
    });
    expect(res.statusCode, res.body).toBe(201);
  });

  it("says what the group requires, and whether the viewer has it", async () => {
    const expected = {
      slug: providerSlug,
      name: "Naturforeningen",
      shortName: "NF",
      verifyLabel: "Bekræft NF-medlemskab",
      signupLabel: "Bliv medlem af NF",
    };
    const mine = await as(app, strangerSession, { method: "GET", url: `/api/v1/groups/${hjoerring.id}` });
    expect(mine.json().data.joinRequirement).toEqual({ provider: expected, satisfied: false });

    const theirs = await as(app, verifiedSession, { method: "GET", url: `/api/v1/groups/${hjoerring.id}` });
    expect(theirs.json().data.joinRequirement).toEqual({ provider: expected, satisfied: true });

    const anonymous = await as(app, null, { method: "GET", url: `/api/v1/groups/${hjoerring.id}` });
    expect(anonymous.json().data.joinRequirement).toEqual({ provider: expected, satisfied: false });

    const plain = await as(app, strangerSession, { method: "GET", url: `/api/v1/groups/${third.id}` });
    expect(plain.json().data.joinRequirement).toBeNull();

    const listed = await as(app, strangerSession, {
      method: "GET",
      url: `/api/v1/groups?parent=${national.id}`,
    });
    expect(listed.statusCode, listed.body).toBe(200);
    const row = (listed.json().data as { id: number; joinRequirement: unknown }[]).find((g) => g.id === hjoerring.id);
    expect(row?.joinRequirement).toEqual({ provider: expected, satisfied: false });
  });
});

describe("require holds on every join path, not only PUT /membership", () => {
  it("an event RSVP with joinGroup does not join a require group without the verification", async () => {
    const host = await createSignedInUser({ name: "Vært" });
    const joiner = await createSignedInUser({ name: "Uden Medlemskab" });
    const verifiedJoiner = await createSignedInUser({ name: "Med Medlemskab" });
    await verify(verifiedJoiner.id, hjoerringMember);
    const hostGroup = await createGroup({ privacyLevel: "private_group", name: uniq("vært") });
    const gated = await createGroup({ name: uniq("kræver") });
    await rule(gated, "require", "dn_medlem", true);
    await createMembership(host.id, hostGroup.id, { role: "admin" });
    await createMembership(host.id, gated.id, { role: "admin" });
    const hostSession = await signIn(app, host.email);

    const created = await as(app, hostSession, {
      method: "POST",
      url: "/api/v1/events",
      headers: { "idempotency-key": uniq("ev") },
      payload: {
        title: uniq("tur"),
        startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
        groupIds: [hostGroup.id, gated.id],
        isPublic: true,
        openSignup: true,
        signupGroupId: gated.id,
      },
    });
    expect(created.statusCode, created.body).toBe(201);
    const eventId = created.json().data.id as number;

    const rsvp = await as(app, await signIn(app, joiner.email), {
      method: "PUT",
      url: `/api/v1/events/${eventId}/rsvp`,
      payload: { status: "going", joinGroup: true },
    });
    // The answer to the event stands; the group is simply not joined.
    expect(rsvp.statusCode, rsvp.body).toBe(200);
    expect((await memberships(joiner.id)).get(gated.id)).toBeUndefined();

    const ok = await as(app, await signIn(app, verifiedJoiner.email), {
      method: "PUT",
      url: `/api/v1/events/${eventId}/rsvp`,
      payload: { status: "going", joinGroup: true },
    });
    expect(ok.statusCode, ok.body).toBe(200);
    expect((await memberships(verifiedJoiner.id)).get(gated.id)).toMatchObject({ status: "active" });
  });
});

describe("two rule runs at once for one person", () => {
  it("both succeed and leave one membership per group", async () => {
    const person = await createSignedInUser();
    await verify(person.id, hjoerringMember);
    const results = await Promise.all(Array.from({ length: 8 }, () => run(person.id)));
    const joined = results.flatMap((r) => r.joined).sort();
    expect(joined).toEqual(ids(national, hjoerring));
    const rows = await admin`SELECT group_id FROM memberships WHERE user_id = ${person.id}`;
    expect(rows).toHaveLength(2);
  });
});

describe("with THETA_INTEROP off", () => {
  let offApp: FastifyInstance;

  beforeAll(async () => {
    process.env.THETA_INTEROP = "0";
    resetConfig();
    offApp = await buildServer();
  });

  afterAll(async () => {
    await offApp.close();
    process.env.THETA_INTEROP = "1";
    resetConfig();
  });

  it("neither gates the join nor shows a requirement", async () => {
    const someone = await createSignedInUser();
    const session = await signIn(offApp, someone.email);
    const group = await as(offApp, session, { method: "GET", url: `/api/v1/groups/${viborg.id}` });
    expect(group.json().data.joinRequirement).toBeNull();
    const res = await as(offApp, session, {
      method: "PUT",
      url: `/api/v1/groups/${viborg.id}/membership`,
      payload: {},
    });
    expect(res.statusCode, res.body).toBe(201);
  });
});

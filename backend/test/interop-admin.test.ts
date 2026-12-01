import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import { notificationsRepo, withData } from "../src/data/index.ts";
import {
  applyInteropConfig,
  disableApp,
  disableProvider,
  enableApp,
  enableProvider,
  parseAdminArgs,
  parseInteropConfig,
  removeApp,
  removeInstall,
  removeProvider,
  removeRule,
} from "../src/modules/interop/admin.ts";
import { encryptSecret } from "../src/modules/interop/secrets.ts";
import { applyVerificationRules } from "../src/modules/interop/verification/rules.ts";
import { admin, createGroup, createMembership, createPost, createUser, uniq, type SeededGroup } from "./factories.ts";
import { card, consent, createConnectedApp, install, type SeededApp } from "./interop-app-fixtures.ts";

/**
 * `interop-admin disable | enable | remove` (src/modules/interop/admin.ts):
 * switching an app or a provider off without forgetting anything, and
 * removing configuration without removing anybody from a group. The gates a
 * disabled app or provider meets are tested where those flows are
 * (interop-oidc, interop-card-actions, interop-app-events,
 * interop-verification); the file format's apply is in interop-schema.
 */

const run = promisify(execFile);
const sys = notificationsRepo.withSystemData;

/** A verification provider row, as interop-admin would leave it. */
async function createProvider(): Promise<{ id: number; slug: string }> {
  const slug = uniq("idp");
  const rows = await admin<{ id: string }[]>`
    INSERT INTO verification_providers (slug, name, short_name, issuer, client_id, client_secret_enc,
                                        scopes, verify_label, webhook_secret_enc)
    VALUES (${slug}, 'Test-forening', 'TF', 'https://idp.example.test/oidc', 'theta',
            ${encryptSecret("client-secret")}, 'openid', 'Bekræft', ${encryptSecret("hook-secret")})
    RETURNING id`;
  return { id: Number(rows[0]!.id), slug };
}

async function rule(groupId: number, providerId: number, kind: "require" | "auto_join", claimPath: string) {
  await admin`
    INSERT INTO group_verification_rules (group_id, provider_id, kind, claim_path, equals)
    VALUES (${groupId}, ${providerId}, ${kind}, ${claimPath}, 'true'::jsonb)`;
}

async function verify(userId: number, providerId: number, claims: Record<string, boolean>): Promise<void> {
  await admin`
    INSERT INTO user_verifications (user_id, provider_id, external_sub, claims)
    VALUES (${userId}, ${providerId}, ${uniq("sub")}, ${admin.json(claims)})`;
}

/**
 * A person verified with the provider (claims `{ a: true }` unless given) and
 * made a member of `groupId` by the rules.
 */
async function ruleMember(
  groupId: number,
  providerId: number,
  claims: Record<string, boolean> = { a: true },
): Promise<number> {
  const u = await createUser({ name: "Verificeret Person" });
  await verify(u.id, providerId, claims);
  await createMembership(u.id, groupId);
  await admin`UPDATE memberships SET source = 'verification' WHERE user_id = ${u.id} AND group_id = ${groupId}`;
  return u.id;
}

/** The rules run for one person, as the person — what their next callback or event would do. */
async function rulesRun(userId: number) {
  return withData({ id: userId, isStaff: false }, (ctx) => applyVerificationRules(ctx, userId));
}

async function manualMember(groupId: number): Promise<number> {
  const u = await createUser({ name: "Manuel Person" });
  await createMembership(u.id, groupId);
  return u.id;
}

async function sources(groupId: number): Promise<Record<number, string | null>> {
  const rows = await admin<{ user_id: string; source: string | null }[]>`
    SELECT user_id, source FROM memberships WHERE group_id = ${groupId}`;
  return Object.fromEntries(rows.map((r) => [Number(r.user_id), r.source]));
}

describe("parseAdminArgs", () => {
  it("reads every form of the command line, and nothing else", () => {
    expect(parseAdminArgs(["interop.json"])).toEqual({ command: "apply", path: "interop.json" });
    expect(parseAdminArgs(["disable", "app", "x"])).toEqual({ command: "disable", target: "app", slug: "x" });
    expect(parseAdminArgs(["enable", "provider", "y"])).toEqual({ command: "enable", target: "provider", slug: "y" });
    expect(parseAdminArgs(["remove", "app", "x"])).toEqual({ command: "remove", target: "app", slug: "x", yes: false });
    expect(parseAdminArgs(["remove", "provider", "y", "--yes"])).toEqual({
      command: "remove",
      target: "provider",
      slug: "y",
      yes: true,
    });
    expect(parseAdminArgs(["remove", "--yes", "install", "x", "g"])).toEqual({
      command: "remove",
      target: "install",
      appSlug: "x",
      groupRef: "g",
      yes: true,
    });
    expect(parseAdminArgs(["remove", "rule", "g", "y", "auto_join", "a.b"])).toEqual({
      command: "remove",
      target: "rule",
      groupRef: "g",
      providerSlug: "y",
      kind: "auto_join",
      claimPath: "a.b",
      yes: false,
    });
    for (const bad of [
      [],
      ["a.json", "b.json"],
      ["a.json", "--yes"],
      ["disable"],
      ["disable", "app"],
      ["disable", "app", "x", "--yes"],
      ["disable", "rule", "x"],
      ["enable", "install", "x", "g"],
      ["remove", "app"],
      ["remove", "app", "x", "y"],
      ["remove", "install", "x"],
      ["remove", "rule", "g", "y", "sometimes", "a"],
      ["remove", "rule", "g", "y", "require"],
      ["remove"],
      ["--yes"],
    ]) {
      expect(parseAdminArgs(bad), bad.join(" ")).toBeNull();
    }
  });
});

describe("disable and enable", () => {
  it("switch an app and a provider off and on, idempotently, keeping the first disabled_at", async () => {
    const app = await createConnectedApp({ name: "Skifteapp" });
    const provider = await createProvider();

    const off = await sys((ctx) => disableApp(ctx, app.slug));
    expect(off).toMatchObject({ kind: "app", slug: app.slug });
    expect(off.disabledAt).toBeInstanceOf(Date);
    const again = await sys((ctx) => disableApp(ctx, app.slug));
    expect(again.disabledAt).toEqual(off.disabledAt);
    expect((await sys((ctx) => enableApp(ctx, app.slug))).disabledAt).toBeNull();
    expect((await sys((ctx) => enableApp(ctx, app.slug))).disabledAt).toBeNull();

    const pOff = await sys((ctx) => disableProvider(ctx, provider.slug));
    expect(pOff).toMatchObject({ kind: "provider", slug: provider.slug });
    expect(pOff.disabledAt).toBeInstanceOf(Date);
    expect((await sys((ctx) => enableProvider(ctx, provider.slug))).disabledAt).toBeNull();

    await expect(sys((ctx) => disableApp(ctx, "findes-ikke"))).rejects.toThrow("unknown app: findes-ikke");
    await expect(sys((ctx) => enableProvider(ctx, "findes-ikke"))).rejects.toThrow("unknown provider: findes-ikke");
  });

  it("are not undone by an apply, which warns once per disabled item", async () => {
    const group = await createGroup({ slug: uniq("apply-grp") });
    const slug = uniq("cfg-app");
    const pSlug = uniq("cfg-idp");
    const config = parseInteropConfig({
      apps: [
        {
          slug,
          name: "Fil-app",
          clientId: slug,
          clientSecret: "s",
          redirectUris: ["https://a.example/cb"],
          installInGroups: [group.slug],
        },
      ],
      providers: [
        {
          slug: pSlug,
          name: "Fil-forening",
          shortName: "FF",
          issuer: "https://idp.example/oidc",
          clientId: "theta",
          clientSecret: "s",
          scopes: "openid",
          verifyLabel: "Bekræft",
        },
      ],
    });
    expect((await sys((ctx) => applyInteropConfig(ctx, config))).warnings).toEqual([]);
    await sys((ctx) => disableApp(ctx, slug));
    await sys((ctx) => disableProvider(ctx, pSlug));

    const summary = await sys((ctx) => applyInteropConfig(ctx, config));
    expect(summary.warnings).toEqual([
      `app ${slug} is disabled and stays disabled (interop-admin enable app ${slug})`,
      `provider ${pSlug} is disabled and stays disabled (interop-admin enable provider ${pSlug})`,
    ]);
    const [a] = await admin<{ disabled_at: Date | null }[]>`SELECT disabled_at FROM connected_apps WHERE slug = ${slug}`;
    const [p] = await admin<{ disabled_at: Date | null }[]>`
      SELECT disabled_at FROM verification_providers WHERE slug = ${pSlug}`;
    expect(a!.disabled_at).not.toBeNull();
    expect(p!.disabled_at).not.toBeNull();
  });
});

describe("remove app", () => {
  let app: SeededApp;
  let other: SeededApp;
  let g1: SeededGroup;
  let g2: SeededGroup;
  let banning: SeededGroup;
  let postId: number;
  let person: number;

  beforeAll(async () => {
    app = await createConnectedApp({ name: "Fjernes" });
    other = await createConnectedApp({ name: "Bliver" });
    g1 = await createGroup({ slug: uniq("rm-1") });
    g2 = await createGroup({ slug: uniq("rm-2") });
    banning = await createGroup({ slug: uniq("rm-ban") });
    await install(app, g1.id);
    await install(app, g2.id);
    // A moderator banned the bot somewhere: that row is theirs, and stays.
    await createMembership(app.botUserId, banning.id, { status: "banned" });
    person = (await createUser({ name: "Samtykkende" })).id;
    await consent(person, app.id);
    postId = await createPost({ groupId: g1.id, authorId: app.botUserId, bodyRaw: "Fra appen" });
    await admin`UPDATE posts SET via_app_id = ${app.id} WHERE id = ${postId}`;
    const c = card();
    await admin`INSERT INTO app_cards (app_id, external_id, post_id, card)
                VALUES (${app.id}, ${c.externalId}, ${postId}, ${admin.json(c)})`;
    await admin`INSERT INTO app_posts (app_id, external_id, post_id) VALUES (${app.id}, ${`post:${c.externalId}`}, ${postId})`;

    const payload = (type: string, id: string, body: Record<string, unknown>, grantId: string | null = null) =>
      admin`INSERT INTO oidc_payloads (type, id, payload, grant_id) VALUES (${type}, ${id}, ${admin.json(body as never)}, ${grantId})`;
    await payload("AccessToken", uniq("at"), { clientId: app.clientId, accountId: String(person) }, "g-1");
    await payload("Grant", uniq("gr"), { clientId: app.clientId, accountId: String(person) });
    await payload("Interaction", uniq("ia"), { params: { client_id: app.clientId }, uid: "u" });
    await payload("Session", uniq("se"), {
      accountId: String(person),
      authorizations: { [app.clientId]: { sid: "s1", grantId: "g-1" }, [other.clientId]: { sid: "s2", grantId: "g-2" } },
    });
    await payload("AccessToken", uniq("at"), { clientId: other.clientId, accountId: String(person) }, "g-2");
  });

  async function state() {
    const [row] = await admin<Record<string, string>[]>`
      SELECT (SELECT count(*) FROM connected_apps WHERE id = ${app.id}) AS apps,
             (SELECT count(*) FROM connected_app_groups WHERE app_id = ${app.id}) AS installs,
             (SELECT count(*) FROM connected_app_consents WHERE app_id = ${app.id}) AS consents,
             (SELECT count(*) FROM app_cards WHERE app_id = ${app.id}) AS cards,
             (SELECT count(*) FROM app_posts WHERE app_id = ${app.id}) AS app_posts,
             (SELECT count(*) FROM posts WHERE id = ${postId}) AS post,
             (SELECT count(*) FROM posts WHERE via_app_id = ${app.id}) AS via,
             (SELECT count(*) FROM oidc_payloads WHERE payload ->> 'clientId' = ${app.clientId}
                 OR payload -> 'params' ->> 'client_id' = ${app.clientId}
                 OR jsonb_exists(payload -> 'authorizations', ${app.clientId}::text)) AS mine,
             (SELECT count(*) FROM oidc_payloads WHERE payload ->> 'clientId' = ${other.clientId}
                 OR jsonb_exists(payload -> 'authorizations', ${other.clientId}::text)) AS others,
             (SELECT count(*) FROM memberships WHERE user_id = ${app.botUserId} AND status = 'active') AS bot_active,
             (SELECT count(*) FROM memberships WHERE user_id = ${app.botUserId} AND status = 'banned') AS bot_banned,
             (SELECT count(*) FROM users WHERE id = ${app.botUserId}) AS bot`;
    return Object.fromEntries(Object.entries(row!).map(([k, v]) => [k, Number(v)]));
  }

  const expected = {
    connected_apps: 1,
    connected_app_groups: 2,
    connected_app_consents: 1,
    app_cards: 1,
    app_posts: 1,
    "posts (via_app_id set to NULL)": 1,
    "oidc_payloads (tokens, codes, grants)": 2,
    "oidc_payloads (interactions)": 1,
    "oidc_payloads (sessions: the app's authorization dropped)": 1,
    "memberships (the bot's)": 2,
  };

  it("dry run: reports what it would delete and changes nothing", async () => {
    const before = await state();
    const summary = await sys((ctx) => removeApp(ctx, app.slug, { dryRun: true }));
    expect(summary).toMatchObject({ target: `app ${app.slug}`, dryRun: true, counts: expected, madeManual: [] });
    expect(await state()).toEqual(before);
  });

  it("counts the webhook deliveries still queued for it, in pg-boss's table", async () => {
    // A stand-in for pg-boss 11's `job` table (name, state, data), in a schema
    // of its own so it cannot meet a real queue.
    const schema = "interop_admin_boss";
    const saved = process.env.PGBOSS_SCHEMA;
    await admin.unsafe(`
      CREATE SCHEMA ${schema};
      CREATE TYPE ${schema}.job_state AS ENUM ('created', 'retry', 'active', 'completed', 'cancelled', 'failed');
      CREATE TABLE ${schema}.job (name text NOT NULL, state ${schema}.job_state NOT NULL, data jsonb);`);
    try {
      // `active` may be sending right now, so it is not one that "will end unsent".
      for (const [state, appId] of [
        ["created", app.id],
        ["retry", app.id],
        ["active", app.id],
        ["completed", app.id],
        ["created", other.id],
      ] as const) {
        await admin.unsafe(`INSERT INTO ${schema}.job (name, state, data) VALUES ('theta.app-webhook', $1, $2::text::jsonb)`, [
          state,
          JSON.stringify({ appId, event: {}, attempt: 1 }),
        ]);
      }
      process.env.PGBOSS_SCHEMA = schema;
      resetConfig();
      expect((await sys((ctx) => removeApp(ctx, app.slug, { dryRun: true }))).queuedWebhooks).toBe(2);
      process.env.PGBOSS_SCHEMA = "no_such_schema";
      resetConfig();
      expect((await sys((ctx) => removeApp(ctx, app.slug, { dryRun: true }))).queuedWebhooks).toBeNull();
    } finally {
      if (saved === undefined) delete process.env.PGBOSS_SCHEMA;
      else process.env.PGBOSS_SCHEMA = saved;
      resetConfig();
      await admin.unsafe(`DROP SCHEMA ${schema} CASCADE`);
    }
  });

  it("with --yes: deletes the app and what hangs on it, keeps the bot, its posts and every other app's state", async () => {
    const summary = await sys((ctx) => removeApp(ctx, app.slug, { dryRun: false }));
    expect(summary).toMatchObject({ dryRun: false, counts: expected });
    expect(await state()).toEqual({
      apps: 0,
      installs: 0,
      consents: 0,
      cards: 0,
      app_posts: 0,
      post: 1,
      via: 0,
      mine: 0,
      others: 2,
      bot_active: 0,
      bot_banned: 1,
      bot: 1,
    });
    // The person's session lost only this app's authorization.
    const [session] = await admin<{ payload: { authorizations: Record<string, unknown> } }[]>`
      SELECT payload FROM oidc_payloads WHERE type = 'Session' AND payload ->> 'accountId' = ${String(person)}`;
    expect(Object.keys(session!.payload.authorizations)).toEqual([other.clientId]);
    // The post is still there, without its "via".
    const [post] = await admin<{ via_app_id: number | null; deleted_at: Date | null }[]>`
      SELECT via_app_id, deleted_at FROM posts WHERE id = ${postId}`;
    expect(post).toEqual({ via_app_id: null, deleted_at: null });
  });

  it("fails on an unknown slug and rolls back what the transaction did before", async () => {
    await expect(
      sys(async (ctx) => {
        await disableApp(ctx, other.slug);
        return removeApp(ctx, "findes-ikke", { dryRun: false });
      }),
    ).rejects.toThrow("unknown app: findes-ikke");
    const [row] = await admin<{ disabled_at: Date | null }[]>`SELECT disabled_at FROM connected_apps WHERE id = ${other.id}`;
    expect(row!.disabled_at).toBeNull();
  });
});

describe("remove install", () => {
  it("dry run changes nothing; with --yes the installation and the bot's membership there go, the posts stay", async () => {
    const app = await createConnectedApp({ name: "Installeret" });
    const keep = await createGroup({ slug: uniq("inst-keep") });
    const drop = await createGroup({ slug: uniq("inst-drop") });
    await install(app, keep.id);
    await install(app, drop.id);
    const postId = await createPost({ groupId: drop.id, authorId: app.botUserId, bodyRaw: "Fra appen" });
    await admin`UPDATE posts SET via_app_id = ${app.id} WHERE id = ${postId}`;

    const state = async () => ({
      installs: (await admin`SELECT group_id FROM connected_app_groups WHERE app_id = ${app.id} ORDER BY group_id`).map(
        (r) => Number(r.group_id),
      ),
      bot: (await admin`SELECT group_id FROM memberships WHERE user_id = ${app.botUserId} ORDER BY group_id`).map((r) =>
        Number(r.group_id),
      ),
    });
    const before = await state();

    const dry = await sys((ctx) => removeInstall(ctx, app.slug, drop.slug, { dryRun: true }));
    expect(dry).toEqual({
      target: `install ${app.slug} ${drop.slug}`,
      dryRun: true,
      counts: { connected_app_groups: 1, "memberships (the bot's)": 1 },
      madeManual: [],
    });
    expect(await state()).toEqual(before);

    // A group ref may also be the id.
    await sys((ctx) => removeInstall(ctx, app.slug, String(drop.id), { dryRun: false }));
    expect(await state()).toEqual({ installs: [keep.id], bot: [keep.id] });
    const [post] = await admin<{ via_app_id: string | null }[]>`SELECT via_app_id FROM posts WHERE id = ${postId}`;
    expect(Number(post!.via_app_id)).toBe(app.id);

    await expect(sys((ctx) => removeInstall(ctx, app.slug, drop.slug, { dryRun: false }))).rejects.toThrow(
      `app ${app.slug} is not installed in group ${drop.slug}`,
    );
    await expect(sys((ctx) => removeInstall(ctx, app.slug, "findes-ikke", { dryRun: false }))).rejects.toThrow(
      "unknown group: findes-ikke",
    );
  });
});

describe("remove rule", () => {
  it("with another auto_join rule left: turns manual whom the remaining rules would drop, and leaves the rest to them", async () => {
    const provider = await createProvider();
    const group = await createGroup({ slug: uniq("rule-two"), name: "To regler" });
    await rule(group.id, provider.id, "auto_join", "a");
    await rule(group.id, provider.id, "auto_join", "b");
    const onlyA = await ruleMember(group.id, provider.id, { a: true });
    const alsoB = await ruleMember(group.id, provider.id, { a: true, b: true });
    const key = { group: group.slug, provider: provider.slug, kind: "auto_join" as const, claimPath: "a" };
    const before = await sources(group.id);

    const dry = await sys((ctx) => removeRule(ctx, key, { dryRun: true }));
    expect(dry.counts).toEqual({ group_verification_rules: 1, "memberships (made manual)": 1 });
    expect(dry.madeManual).toEqual([{ groupId: group.id, name: "To regler", memberships: 1 }]);
    expect(await sources(group.id)).toEqual(before);

    const summary = await sys((ctx) => removeRule(ctx, key, { dryRun: false }));
    expect(summary.counts).toEqual(dry.counts);
    expect(await sources(group.id)).toEqual({ [onlyA]: null, [alsoB]: "verification" });
    const left = await admin`SELECT claim_path FROM group_verification_rules WHERE group_id = ${group.id}`;
    expect(left.map((r) => r.claim_path)).toEqual(["b"]);

    // Their next rules run removes nobody: A is manual now, B still matches.
    expect(await rulesRun(onlyA)).toEqual({ joined: [], left: [] });
    expect(await rulesRun(alsoB)).toEqual({ joined: [], left: [] });
    expect(await sources(group.id)).toEqual({ [onlyA]: null, [alsoB]: "verification" });
  });

  it("judges a remaining require rule too", async () => {
    const provider = await createProvider();
    const group = await createGroup({ slug: uniq("rule-req") });
    // `a` joined both; `b` (now required alone with `c`) holds only for one.
    await rule(group.id, provider.id, "auto_join", "a");
    await rule(group.id, provider.id, "auto_join", "c");
    await rule(group.id, provider.id, "require", "b");
    const failsRequire = await ruleMember(group.id, provider.id, { a: true, c: true });
    const meetsRequire = await ruleMember(group.id, provider.id, { a: true, b: true, c: true });

    await sys((ctx) =>
      removeRule(ctx, { group: group.slug, provider: provider.slug, kind: "auto_join", claimPath: "a" }, { dryRun: false }),
    );
    expect(await sources(group.id)).toEqual({ [failsRequire]: null, [meetsRequire]: "verification" });
    expect(await rulesRun(failsRequire)).toEqual({ joined: [], left: [] });
  });

  it("turns the rules' memberships manual when no auto_join rule is left, after a dry run that changes nothing", async () => {
    const provider = await createProvider();
    const group = await createGroup({ slug: uniq("rule-last"), name: "Sidste regel" });
    await rule(group.id, provider.id, "auto_join", "a");
    await rule(group.id, provider.id, "require", "a");
    const v1 = await ruleMember(group.id, provider.id);
    const v2 = await ruleMember(group.id, provider.id);
    const manual = await manualMember(group.id);
    const key = { group: group.slug, provider: provider.slug, kind: "auto_join" as const, claimPath: "a" };
    const before = await sources(group.id);

    const dry = await sys((ctx) => removeRule(ctx, key, { dryRun: true }));
    expect(dry).toEqual({
      target: `rule ${group.slug} ${provider.slug} auto_join a`,
      dryRun: true,
      counts: { group_verification_rules: 1, "memberships (made manual)": 2 },
      madeManual: [{ groupId: group.id, name: "Sidste regel", memberships: 2 }],
    });
    expect(await sources(group.id)).toEqual(before);
    expect((await admin`SELECT 1 FROM group_verification_rules WHERE group_id = ${group.id}`).length).toBe(2);

    await sys((ctx) => removeRule(ctx, key, { dryRun: false }));
    // Nobody left: the same three members, all manual now.
    expect(await sources(group.id)).toEqual({ [v1]: null, [v2]: null, [manual]: null });
    const left = await admin`SELECT kind FROM group_verification_rules WHERE group_id = ${group.id}`;
    expect(left.map((r) => r.kind)).toEqual(["require"]);
  });

  it("leaves banned and pending rule-made rows alone, and does not count them", async () => {
    const provider = await createProvider();
    // No auto_join rule left afterwards…
    const last = await createGroup({ slug: uniq("rule-status-last") });
    await rule(last.id, provider.id, "auto_join", "a");
    const active = await ruleMember(last.id, provider.id);
    const banned = await ruleMember(last.id, provider.id);
    const pending = await ruleMember(last.id, provider.id);
    await admin`UPDATE memberships SET status = 'banned' WHERE user_id = ${banned} AND group_id = ${last.id}`;
    await admin`UPDATE memberships SET status = 'pending' WHERE user_id = ${pending} AND group_id = ${last.id}`;
    // …and one left that none of them matches.
    const kept = await createGroup({ slug: uniq("rule-status-kept") });
    await rule(kept.id, provider.id, "auto_join", "a");
    await rule(kept.id, provider.id, "auto_join", "b");
    const keptActive = await ruleMember(kept.id, provider.id);
    const keptPending = await ruleMember(kept.id, provider.id);
    await admin`UPDATE memberships SET status = 'pending' WHERE user_id = ${keptPending} AND group_id = ${kept.id}`;

    const a = await sys((ctx) =>
      removeRule(ctx, { group: last.slug, provider: provider.slug, kind: "auto_join", claimPath: "a" }, { dryRun: false }),
    );
    expect(a.counts["memberships (made manual)"]).toBe(1);
    expect(await sources(last.id)).toEqual({ [active]: null, [banned]: "verification", [pending]: "verification" });

    const b = await sys((ctx) =>
      removeRule(ctx, { group: kept.slug, provider: provider.slug, kind: "auto_join", claimPath: "a" }, { dryRun: false }),
    );
    expect(b.counts["memberships (made manual)"]).toBe(1);
    expect(await sources(kept.id)).toEqual({ [keptActive]: null, [keptPending]: "verification" });
  });

  it("fails on an unknown rule, provider or group", async () => {
    const provider = await createProvider();
    const group = await createGroup({ slug: uniq("rule-none") });
    const remove = (r: { group: string; provider: string }) =>
      sys((ctx) => removeRule(ctx, { ...r, kind: "require", claimPath: "a" }, { dryRun: false }));
    await expect(remove({ group: group.slug, provider: provider.slug })).rejects.toThrow(
      `unknown rule ${group.slug} ${provider.slug} require a`,
    );
    await expect(remove({ group: group.slug, provider: "findes-ikke" })).rejects.toThrow("unknown provider: findes-ikke");
    await expect(remove({ group: "findes-ikke", provider: provider.slug })).rejects.toThrow("unknown group: findes-ikke");
  });
});

describe("remove provider", () => {
  it("deletes the provider with its verifications and rules, and settles every group that had one of its rules", async () => {
    const provider = await createProvider();
    const stays = await createProvider();
    // Only this provider's auto_join rule: its memberships become manual.
    const alone = await createGroup({ slug: uniq("prov-alone"), name: "Alene" });
    await rule(alone.id, provider.id, "auto_join", "a");
    const a1 = await ruleMember(alone.id, provider.id);
    // A rule over a second provider remains: whom it still admits stays the
    // rules', whom it would drop turns manual.
    const shared = await createGroup({ slug: uniq("prov-shared"), name: "Delt" });
    await rule(shared.id, provider.id, "auto_join", "a");
    await rule(shared.id, stays.id, "auto_join", "a");
    const onlyGone = await ruleMember(shared.id, provider.id);
    const both = await ruleMember(shared.id, provider.id);
    await verify(both, stays.id, { a: true });
    // A revoked verification is deleted with the provider too, and counted.
    const revoked = await createUser({ name: "Tidligere" });
    await verify(revoked.id, provider.id, { a: true });
    await admin`UPDATE user_verifications SET revoked_at = now()
                 WHERE provider_id = ${provider.id} AND user_id = ${revoked.id}`;

    const state = async () => ({
      providers: (await admin`SELECT 1 FROM verification_providers WHERE id = ${provider.id}`).length,
      verifications: (await admin`SELECT 1 FROM user_verifications WHERE provider_id = ${provider.id}`).length,
      rules: (await admin`SELECT 1 FROM group_verification_rules WHERE provider_id = ${provider.id}`).length,
      alone: await sources(alone.id),
      shared: await sources(shared.id),
    });
    const before = await state();

    const dry = await sys((ctx) => removeProvider(ctx, provider.slug, { dryRun: true }));
    expect(dry).toEqual({
      target: `provider ${provider.slug}`,
      dryRun: true,
      counts: {
        verification_providers: 1,
        user_verifications: 4,
        "user_verifications (of which live)": 3,
        group_verification_rules: 2,
        "memberships (made manual)": 2,
      },
      // In group id order (ids are random, OSO-883).
      madeManual: [
        { groupId: alone.id, name: "Alene", memberships: 1 },
        { groupId: shared.id, name: "Delt", memberships: 1 },
      ].sort((x, y) => x.groupId - y.groupId),
    });
    expect(await state()).toEqual(before);

    const done = await sys((ctx) => removeProvider(ctx, provider.slug, { dryRun: false }));
    expect(done.counts).toEqual(dry.counts);
    expect(await state()).toEqual({
      providers: 0,
      verifications: 0,
      rules: 0,
      alone: { [a1]: null },
      shared: { [onlyGone]: null, [both]: "verification" },
    });
    // Nobody is taken out by their next rules run either.
    expect(await rulesRun(onlyGone)).toEqual({ joined: [], left: [] });
    expect(await rulesRun(both)).toEqual({ joined: [], left: [] });
    expect(await sources(shared.id)).toEqual({ [onlyGone]: null, [both]: "verification" });
    expect((await admin`SELECT 1 FROM group_verification_rules WHERE provider_id = ${stays.id}`).length).toBe(1);

    await expect(sys((ctx) => removeProvider(ctx, provider.slug, { dryRun: false }))).rejects.toThrow(
      `unknown provider: ${provider.slug}`,
    );
  });

  it("is recreated by an apply of a file that still lists it", async () => {
    const provider = await createProvider();
    await sys((ctx) => removeProvider(ctx, provider.slug, { dryRun: false }));
    const config = parseInteropConfig({
      providers: [
        {
          slug: provider.slug,
          name: "Test-forening",
          shortName: "TF",
          issuer: "https://idp.example.test/oidc",
          clientId: "theta",
          clientSecret: "s",
          scopes: "openid",
          verifyLabel: "Bekræft",
        },
      ],
    });
    await sys((ctx) => applyInteropConfig(ctx, config));
    const rows = await admin<{ id: string }[]>`SELECT id FROM verification_providers WHERE slug = ${provider.slug}`;
    expect(rows).toHaveLength(1);
    expect(Number(rows[0]!.id)).not.toBe(provider.id);
  });
});

describe("the command line", () => {
  let dir: string;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "interop-admin-cli-"));
  });

  async function cli(...args: string[]): Promise<{ code: number; stdout: string; stderr: string }> {
    try {
      const { stdout, stderr } = await run(
        process.execPath,
        ["--experimental-strip-types", "--no-warnings", "tools/interop-admin.ts", ...args],
        { env: process.env, cwd: process.cwd() },
      );
      return { code: 0, stdout, stderr };
    } catch (err) {
      const e = err as { code: number; stdout: string; stderr: string };
      return { code: e.code, stdout: e.stdout, stderr: e.stderr };
    }
  }

  it("prints a dry run and exits 0; --yes applies; a bad line prints the usage; an unknown slug is one line and exit 1", async () => {
    const app = await createConnectedApp({ name: "Kommandolinje" });
    const group = await createGroup({ slug: uniq("cli") });
    await install(app, group.id);

    const dry = await cli("remove", "app", app.slug);
    expect(dry.code, dry.stderr).toBe(0);
    expect(dry.stdout).toContain(`interop-admin: remove app ${app.slug} (dry run)`);
    expect(dry.stdout).toMatch(/connected_app_groups\s+1/);
    expect(dry.stdout).toContain("dry run — pass --yes to apply");
    expect((await admin`SELECT 1 FROM connected_apps WHERE id = ${app.id}`).length).toBe(1);

    const off = await cli("disable", "app", app.slug);
    expect(off.code, off.stderr).toBe(0);
    expect(off.stdout).toMatch(new RegExp(`app ${app.slug} is disabled \\(since `));
    const on = await cli("enable", "app", app.slug);
    expect(on.stdout).toContain(`app ${app.slug} is enabled`);

    const yes = await cli("remove", "app", app.slug, "--yes");
    expect(yes.code, yes.stderr).toBe(0);
    expect(yes.stdout).toContain("done");
    expect((await admin`SELECT 1 FROM connected_apps WHERE id = ${app.id}`).length).toBe(0);

    const unknown = await cli("remove", "app", app.slug, "--yes");
    expect(unknown.code).toBe(1);
    expect(unknown.stderr.trim()).toBe(`interop-admin: unknown app: ${app.slug}`);

    const usage = await cli("remove", "rule", "x");
    expect(usage.code).toBe(1);
    expect(usage.stderr).toContain("interop-admin remove  rule <group-ref>");

    // Apply is still the default form, and says when it leaves something switched off.
    const provider = await createProvider();
    await sys((ctx) => disableProvider(ctx, provider.slug));
    const file = join(dir, "config.json");
    writeFileSync(
      file,
      JSON.stringify({
        providers: [
          {
            slug: provider.slug,
            name: "Test-forening",
            shortName: "TF",
            issuer: "https://idp.example.test/oidc",
            clientId: "theta",
            clientSecret: "s",
            scopes: "openid",
            verifyLabel: "Bekræft",
          },
        ],
      }),
    );
    const applied = await cli(file);
    expect(applied.code, applied.stderr).toBe(0);
    expect(applied.stderr.trim()).toBe(
      `interop-admin: warning: provider ${provider.slug} is disabled and stays disabled ` +
        `(interop-admin enable provider ${provider.slug})`,
    );
  }, 60_000);
});

afterAll(async () => {
  await notificationsRepo.closeSystemData();
});

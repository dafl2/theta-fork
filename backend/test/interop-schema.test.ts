import { execFile } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { notificationsRepo } from "../src/data/index.ts";
import {
  applyInteropConfig,
  parseInteropConfig,
} from "../src/modules/interop/admin.ts";
import { decryptSecret, verifyClientSecret } from "../src/modules/interop/secrets.ts";
import {
  admin,
  createGroup,
  createMembership,
  createPost,
  createUser,
  truncateAll,
} from "./factories.ts";

/**
 * drizzle/0113_interop: the tables connected apps, the OIDC provider and
 * external verification are built on, their RLS decisions (documented in
 * src/modules/interop/README.md), and the `interop-admin` tool that fills them
 * from a JSON file.
 */

const run = promisify(execFile);

const APP_URL = process.env.DATABASE_URL!;
const app = postgres(APP_URL, { max: 1, prepare: false, onnotice: () => {} });

afterAll(async () => {
  await app.end();
});

/** A transaction on the unprivileged connection with the viewer pinned, as a request runs. */
async function asViewer<T>(
  viewerId: number | null,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${viewerId == null ? "" : String(viewerId)}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/** The id of a `RETURNING id` row; postgres.js hands a bigint back as a string. */
function idOf(rows: { id: string }[]): number {
  return Number(rows[0]!.id);
}

const TABLES = [
  "connected_apps",
  "connected_app_groups",
  "connected_app_consents",
  "oidc_payloads",
  "verification_providers",
  "user_verifications",
  "group_verification_rules",
  "app_cards",
  "processed_events",
];

describe("0113_interop: the tables", () => {
  it("creates every interop table", async () => {
    const rows = await admin<{ table_name: string }[]>`
      select table_name from information_schema.tables
       where table_schema = 'public' and table_name in ${admin(TABLES)}`;
    expect(rows.map((r) => r.table_name).sort()).toEqual([...TABLES].sort());
  });

  it("adds posts.via_app_id and memberships.source", async () => {
    const rows = await admin<{ table_name: string; column_name: string; is_nullable: string }[]>`
      select table_name, column_name, is_nullable from information_schema.columns
       where table_schema = 'public'
         and ((table_name = 'posts' and column_name = 'via_app_id')
           or (table_name = 'memberships' and column_name = 'source'))
       order by table_name`;
    expect(rows).toEqual([
      { table_name: "memberships", column_name: "source", is_nullable: "YES" },
      { table_name: "posts", column_name: "via_app_id", is_nullable: "YES" },
    ]);
  });

  it("gives wire-facing ids a random public id, not a sequence", async () => {
    const rows = await admin<{ table_name: string; column_default: string }[]>`
      select table_name, column_default from information_schema.columns
       where table_schema = 'public' and column_name = 'id'
         and table_name in ('connected_apps', 'verification_providers',
                            'group_verification_rules', 'app_cards')
       order by table_name`;
    expect(rows).toHaveLength(4);
    for (const r of rows) expect(r.column_default).toContain("gen_public_id");
  });

  it("enables and forces RLS exactly where the README says", async () => {
    const rows = await admin<{ relname: string; relrowsecurity: boolean; relforcerowsecurity: boolean }[]>`
      select relname, relrowsecurity, relforcerowsecurity from pg_class
       where relnamespace = 'public'::regnamespace and relname in ${admin(TABLES)}
       order by relname`;
    const on = rows.filter((r) => r.relrowsecurity && r.relforcerowsecurity).map((r) => r.relname);
    expect(on.sort()).toEqual(
      [
        "app_cards",
        "connected_app_consents",
        "connected_app_groups",
        "connected_apps",
        "group_verification_rules",
        "user_verifications",
        "verification_providers",
      ].sort(),
    );
  });

  it("constrains group_verification_rules.kind and memberships.source", async () => {
    const g = await createGroup();
    const u = await createUser();
    const [p] = await admin<{ id: number }[]>`
      insert into verification_providers (slug, name, short_name, issuer, client_id,
                                          client_secret_enc, scopes, verify_label)
      values ('chk', 'Chk', 'C', 'https://idp.example', 'c', 'k1.x', 'openid', 'Bekræft')
      returning id`;
    await expect(
      admin`insert into group_verification_rules (group_id, provider_id, kind, claim_path, equals)
            values (${g.id}, ${p!.id}, 'sometimes', 'a', 'true')`,
    ).rejects.toThrow(/group_verification_rules_kind_check/);
    await expect(
      admin`insert into memberships (user_id, group_id, status, source)
            values (${u.id}, ${g.id}, 'active', 'magic')`,
    ).rejects.toThrow(/memberships_source_check/);
    await admin`insert into memberships (user_id, group_id, status, source)
                values (${u.id}, ${g.id}, 'active', 'verification')`;
  });

  it("links one external subject to at most one Theta user per provider", async () => {
    const [a, b] = [await createUser(), await createUser()];
    const [p] = await admin<{ id: number }[]>`
      insert into verification_providers (slug, name, short_name, issuer, client_id,
                                          client_secret_enc, scopes, verify_label)
      values ('uniq', 'U', 'U', 'https://idp.example', 'c', 'k1.x', 'openid', 'Bekræft')
      returning id`;
    await admin`insert into user_verifications (user_id, provider_id, external_sub)
                values (${a.id}, ${p!.id}, 'm-1')`;
    await expect(
      admin`insert into user_verifications (user_id, provider_id, external_sub)
            values (${b.id}, ${p!.id}, 'm-1')`,
    ).rejects.toThrow(/user_verifications_provider_id_external_sub_key/);
  });
});

describe("0113_interop: RLS", () => {
  let alice: number;
  let bob: number;
  let botUser: number;
  let appId: number;
  let otherAppId: number;
  let providerId: number;
  let secretPostCardId: number;

  beforeAll(async () => {
    alice = (await createUser()).id;
    bob = (await createUser()).id;
    botUser = (await createUser({ isBot: true })).id;
    appId = idOf(await admin<{ id: string }[]>`
      insert into connected_apps (slug, name, client_id, client_secret_hash, bot_user_id)
      values ('rls-app', 'RLS App', 'rls-app', 'k1.x', ${botUser}) returning id`);
    otherAppId = idOf(await admin<{ id: string }[]>`
      insert into connected_apps (slug, name, client_id, client_secret_hash)
      values ('rls-other', 'RLS Other', 'rls-other', 'k1.x') returning id`);
    await admin`insert into connected_app_consents (user_id, app_id, scopes) values
      (${alice}, ${appId}, '{openid}'), (${bob}, ${appId}, '{openid}'),
      (${bob}, ${otherAppId}, '{openid}')`;
    providerId = idOf(await admin<{ id: string }[]>`
      insert into verification_providers (slug, name, short_name, issuer, client_id,
                                          client_secret_enc, scopes, verify_label)
      values ('rls', 'R', 'R', 'https://idp.example', 'c', 'k1.x', 'openid', 'Bekræft')
      returning id`);
    await admin`insert into user_verifications (user_id, provider_id, external_sub, claims) values
      (${alice}, ${providerId}, 'a', '{"x":1}'), (${bob}, ${providerId}, 'b', '{"x":2}')`;

    const secret = await createGroup({ privacyLevel: "secret_group" });
    await createMembership(alice, secret.id);
    const postId = await createPost({ groupId: secret.id, authorId: alice, bodyRaw: "hemmelig" });
    secretPostCardId = idOf(await admin<{ id: string }[]>`
      insert into app_cards (app_id, external_id, post_id, card)
      values (${appId}, 'c-1', ${postId}, '{"version":"theta.card/v1"}') returning id`);
  });

  it("shows a person their own consents and verifications, and nobody else's", async () => {
    const seen = await asViewer(alice, async (tx) => ({
      consents: await tx<{ user_id: number }[]>`select user_id from connected_app_consents`,
      verifications: await tx<{ user_id: number }[]>`select user_id from user_verifications`,
    }));
    expect(seen.consents.map((r) => Number(r.user_id))).toEqual([alice]);
    expect(seen.verifications.map((r) => Number(r.user_id))).toEqual([alice]);

    const anon = await asViewer(null, async (tx) => ({
      consents: await tx`select 1 from connected_app_consents`,
      verifications: await tx`select 1 from user_verifications`,
    }));
    expect(anon.consents).toHaveLength(0);
    expect(anon.verifications).toHaveLength(0);
  });

  it("refuses writing somebody else's verification", async () => {
    await expect(
      asViewer(alice, (tx) => tx`update user_verifications set claims = '{}' where user_id = ${bob}
                                 returning 1`),
    ).resolves.toHaveLength(0);
    await expect(
      asViewer(alice, (tx) => tx`insert into user_verifications (user_id, provider_id, external_sub)
                                 values (${bob}, ${providerId}, 'forged')`),
    ).rejects.toThrow(/row-level security/);
  });

  it("lets an app (acting as its bot user) read the consents granted to it, and only those", async () => {
    const rows = await asViewer(botUser, (tx) =>
      tx<{ user_id: number; app_id: number }[]>`select user_id, app_id from connected_app_consents`,
    );
    // Ids are random (publicPk), so compare as sets.
    expect(rows.map((r) => [Number(r.user_id), Number(r.app_id)])).toEqual(
      expect.arrayContaining([
        [alice, appId],
        [bob, appId],
      ]),
    );
    expect(rows).toHaveLength(2);
  });

  it("hides a card on a post the viewer cannot see", async () => {
    expect(await asViewer(alice, (tx) => tx`select id from app_cards`)).toHaveLength(1);
    expect(await asViewer(bob, (tx) => tx`select id from app_cards where id = ${secretPostCardId}`)).toHaveLength(0);
    expect(await asViewer(null, (tx) => tx`select id from app_cards`)).toHaveLength(0);
  });

  it("lets anybody read the registry, and only platform admins write it", async () => {
    expect(await asViewer(null, (tx) => tx`select id from connected_apps`)).toHaveLength(2);
    expect(
      await asViewer(null, (tx) => tx`select id from verification_providers where id = ${providerId}`),
    ).toHaveLength(1);
    await expect(
      asViewer(alice, (tx) => tx`insert into connected_apps (slug, name, client_id, client_secret_hash)
                                 values ('evil', 'Evil', 'evil', 'k1.x')`),
    ).rejects.toThrow(/row-level security/);
    expect(
      await asViewer(alice, (tx) => tx`update verification_providers set name = 'x' returning 1`),
    ).toHaveLength(0);
  });
});

describe("interop-admin", () => {
  let dir: string;
  let configPath: string;

  const config = {
    apps: [
      {
        slug: "vores-test",
        name: "Vores Test",
        description: "En forbundet app",
        logoUrl: "https://vores.example/logo.svg",
        clientId: "vores-test",
        clientSecret: "env:INTEROP_TEST_CLIENT_SECRET",
        redirectUris: ["https://vores.example/auth/callback"],
        postLogoutRedirectUris: ["https://vores.example/"],
        webhookUrl: "https://vores.example/api/hooks/theta",
        webhookSecret: "literal-webhook-secret",
        installInGroups: ["admin-national", "admin-local"],
      },
    ],
    providers: [
      {
        slug: "idp",
        name: "Test-forening",
        shortName: "TF",
        issuer: "https://idp.example/oidc",
        clientId: "theta-test",
        clientSecret: "env:INTEROP_TEST_PROVIDER_SECRET",
        scopes: "openid profile email medlemskab",
        badgeClaim: "theta_badge",
        verifyLabel: "Bekræft medlemskab",
        signupLabel: "Bliv medlem",
        webhookSecret: "provider-webhook-secret",
      },
    ],
    rules: [
      { group: "admin-national", provider: "idp", kind: "require", claimPath: "medlem", equals: true },
      { group: "admin-national", provider: "idp", kind: "auto_join", claimPath: "medlem", equals: true },
      { group: "admin-local", provider: "idp", kind: "auto_join", claimPath: "afdeling.kode", equals: "lokal" },
    ],
  };

  const env = {
    INTEROP_TEST_CLIENT_SECRET: "client-secret-from-env",
    INTEROP_TEST_PROVIDER_SECRET: "provider-secret-from-env",
  };

  async function counts(): Promise<Record<string, number>> {
    const [row] = await admin<Record<string, string>[]>`
      select (select count(*) from connected_apps) as apps,
             (select count(*) from connected_app_groups) as installs,
             (select count(*) from verification_providers) as providers,
             (select count(*) from group_verification_rules) as rules,
             (select count(*) from users where is_bot) as bots,
             (select count(*) from memberships) as memberships`;
    return Object.fromEntries(Object.entries(row!).map(([k, v]) => [k, Number(v)]));
  }

  beforeAll(async () => {
    // The describes above leave users, groups and memberships behind; this one counts globally.
    await truncateAll();
    await createGroup({ slug: "admin-national" });
    await createGroup({ slug: "admin-local" });
    dir = mkdtempSync(join(tmpdir(), "interop-admin-"));
    configPath = join(dir, "config.json");
    writeFileSync(configPath, JSON.stringify(config));
  });

  async function runTool(): Promise<string> {
    const { stdout } = await run(
      process.execPath,
      ["--experimental-strip-types", "--no-warnings", "tools/interop-admin.ts", configPath],
      { env: { ...process.env, ...env }, cwd: process.cwd() },
    );
    return stdout;
  }

  it("applies a config, and a second run leaves the same state", async () => {
    await runTool();
    const first = await counts();
    expect(first).toMatchObject({ apps: 1, installs: 2, providers: 1, rules: 3, bots: 1, memberships: 2 });

    const snapshot = async () => ({
      apps: await admin`select id, slug, name, description, logo_url, client_id, client_secret_hash,
                               redirect_uris, post_logout_redirect_uris, webhook_url,
                               webhook_secret_enc, bot_user_id from connected_apps`,
      providers: await admin`select id, slug, client_secret_enc, webhook_secret_enc from verification_providers`,
      rules: await admin`select id, group_id, provider_id, kind, claim_path, equals
                           from group_verification_rules order by id`,
    });
    const before = await snapshot();

    await runTool();
    expect(await counts()).toEqual(first);
    expect(await snapshot()).toEqual(before);
  }, 60_000);

  it("stores the app with its bot, installs it, and keeps secrets out of plaintext", async () => {
    const [row] = await admin<{
      client_secret_hash: string;
      webhook_secret_enc: string;
      bot_user_id: number;
      redirect_uris: string[];
    }[]>`select client_secret_hash, webhook_secret_enc, bot_user_id, redirect_uris
           from connected_apps where slug = 'vores-test'`;
    expect(row!.redirect_uris).toEqual(["https://vores.example/auth/callback"]);
    expect(verifyClientSecret({ clientSecretHash: row!.client_secret_hash }, "client-secret-from-env")).toBe(true);
    expect(row!.webhook_secret_enc).not.toContain("literal-webhook-secret");
    expect(decryptSecret(row!.webhook_secret_enc)).toBe("literal-webhook-secret");

    const [bot] = await admin<{ name: string; is_bot: boolean }[]>`
      select name, is_bot from users where id = ${row!.bot_user_id}`;
    expect(bot).toEqual({ name: "Vores Test", is_bot: true });

    const installed = await admin<{ legacy_slug: string; member: boolean }[]>`
      select g.legacy_slug,
             exists (select 1 from memberships m where m.group_id = g.id
                       and m.user_id = ${row!.bot_user_id} and m.status = 'active') as member
        from connected_app_groups cag join groups g on g.id = cag.group_id
       order by g.legacy_slug`;
    expect(installed).toEqual([
      { legacy_slug: "admin-local", member: true },
      { legacy_slug: "admin-national", member: true },
    ]);

    const [provider] = await admin<{ client_secret_enc: string; webhook_secret_enc: string }[]>`
      select client_secret_enc, webhook_secret_enc from verification_providers where slug = 'idp'`;
    expect(decryptSecret(provider!.client_secret_enc)).toBe("provider-secret-from-env");
    expect(decryptSecret(provider!.webhook_secret_enc)).toBe("provider-webhook-secret");

    const rules = await admin<{ kind: string; claim_path: string; equals: unknown }[]>`
      select kind, claim_path, equals from group_verification_rules order by claim_path, kind`;
    expect(rules).toEqual([
      { kind: "auto_join", claim_path: "afdeling.kode", equals: "lokal" },
      { kind: "auto_join", claim_path: "medlem", equals: true },
      { kind: "require", claim_path: "medlem", equals: true },
    ]);
  });

  it("updates a changed value in place", async () => {
    const changed = parseInteropConfig(
      {
        ...config,
        apps: [{ ...config.apps[0]!, name: "Vores Test 2" }],
        rules: [{ ...config.rules[2]!, equals: "anden" }],
      },
      env,
    );
    const before = await counts();
    await notificationsRepo.withSystemData((ctx) => applyInteropConfig(ctx, changed));
    expect(await counts()).toEqual(before);
    const [bot] = await admin<{ name: string }[]>`
      select u.name from users u join connected_apps a on a.bot_user_id = u.id`;
    expect(bot!.name).toBe("Vores Test 2");
    const [rule] = await admin<{ equals: unknown }[]>`
      select equals from group_verification_rules where claim_path = 'afdeling.kode'`;
    expect(rule!.equals).toBe("anden");
  });

  it("refuses an unknown group slug and writes nothing", async () => {
    const before = await counts();
    const bad = parseInteropConfig(
      {
        apps: [{ ...config.apps[0]!, slug: "ny-app", clientId: "ny-app", installInGroups: ["findes-ikke"] }],
      },
      env,
    );
    await expect(
      notificationsRepo.withSystemData((ctx) => applyInteropConfig(ctx, bad)),
    ).rejects.toThrow(/findes-ikke/);
    expect(await counts()).toEqual(before);
  });

  it("refuses a secret whose env variable is unset, and a malformed config", () => {
    expect(() => parseInteropConfig(config, {})).toThrow(/INTEROP_TEST_CLIENT_SECRET/);
    expect(() => parseInteropConfig({ apps: [{ slug: "x" }] }, env)).toThrow();
    expect(() =>
      parseInteropConfig({ rules: [{ ...config.rules[0]!, kind: "sometimes" }] }, env),
    ).toThrow();
    expect(() => parseInteropConfig({ rules: [{ ...config.rules[0]!, equals: null }] }, env)).toThrow(
      /null/,
    );
    expect(() => parseInteropConfig({ apps: [], extra: 1 }, env)).toThrow();
  });
});

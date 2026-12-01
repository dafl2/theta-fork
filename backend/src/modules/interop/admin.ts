import { z } from "zod";
import { config } from "../../config.ts";
import { authRepo, interopRepo, verificationsRepo, type DataContext } from "../../data/index.ts";
import { QUEUES } from "../notifications/queue.ts";
import { decryptSecret, encryptSecret, hashClientSecret } from "./secrets.ts";
import { rulesAdmit } from "./verification/rules.ts";

/**
 * THE INTEROP REGISTRY, FROM A FILE. `tools/interop-admin.ts <config.json>`
 * parses with `parseInteropConfig` and applies with `applyInteropConfig` in one
 * owner-connection transaction. The format is documented in ./README.md.
 *
 * IDEMPOTENT, AND ADDITIVE. Every apply upserts by natural key — an app or a
 * provider by `slug`, a rule by (group, provider, kind, claim path), an
 * installation by (app, group) — so running the same file twice leaves the
 * same rows. Nothing the file does not mention is deleted: removing an app or
 * a rule is a deliberate act, not a side effect of an omitted line.
 *
 * All or nothing: an unknown group or provider slug throws, and the
 * transaction the caller opened rolls everything back.
 *
 * NOR DOES IT SWITCH ANYTHING ON OR OFF. `disabled_at` is not in the file
 * format: `disableApp`/`enableApp` and `disableProvider`/`enableProvider`
 * (below) are the only switches, so re-applying the usual file cannot quietly
 * bring back an app somebody switched off. An apply that names a disabled app
 * or provider says so (`ApplySummary.warnings`).
 *
 * REMOVING is its own set of commands (`removeApp`, `removeProvider`,
 * `removeInstall`, `removeRule`, below), each with a dry run.
 */

/** A literal, or `env:NAME` to read it from the environment at apply time. */
const secretRef = z.string().min(1);

const appSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().min(1),
  description: z.string().nullish(),
  logoUrl: z.url().nullish(),
  clientId: z.string().min(1),
  clientSecret: secretRef,
  redirectUris: z.array(z.url()).default([]),
  postLogoutRedirectUris: z.array(z.url()).default([]),
  webhookUrl: z.url().nullish(),
  webhookSecret: secretRef.nullish(),
  installInGroups: z.array(z.string().min(1)).default([]),
});

const providerSchema = z.object({
  slug: z.string().regex(/^[a-z0-9][a-z0-9-]*$/),
  name: z.string().min(1),
  shortName: z.string().min(1),
  issuer: z.url(),
  clientId: z.string().min(1),
  clientSecret: secretRef,
  /** Space-separated, as OAuth sends it; an array is joined. */
  scopes: z.union([z.string().min(1), z.array(z.string().min(1)).min(1)]),
  badgeClaim: z.string().min(1).nullish(),
  verifyLabel: z.string().min(1),
  signupLabel: z.string().min(1).nullish(),
  webhookSecret: secretRef.nullish(),
});

const ruleSchema = z.object({
  group: z.string().min(1),
  provider: z.string().min(1),
  kind: z.enum(["require", "auto_join"]),
  claimPath: z.string().min(1),
  // Any JSON value but null: a jsonb NULL and a JSON null are too easy to
  // confuse, and "the claim is absent" is not a rule anybody needs yet.
  equals: z.json().refine((v) => v !== null, "equals may not be null"),
});

const configSchema = z
  .object({
    apps: z.array(appSchema).default([]),
    providers: z.array(providerSchema).default([]),
    rules: z.array(ruleSchema).default([]),
  })
  .strict();

export interface ResolvedApp {
  slug: string;
  name: string;
  description: string | null;
  logoUrl: string | null;
  clientId: string;
  clientSecret: string;
  redirectUris: string[];
  postLogoutRedirectUris: string[];
  webhookUrl: string | null;
  webhookSecret: string | null;
  installInGroups: string[];
}

export interface ResolvedProvider {
  slug: string;
  name: string;
  shortName: string;
  issuer: string;
  clientId: string;
  clientSecret: string;
  scopes: string;
  badgeClaim: string | null;
  verifyLabel: string;
  signupLabel: string | null;
  webhookSecret: string | null;
}

export type ResolvedRule = z.infer<typeof ruleSchema>;

export interface InteropConfig {
  apps: ResolvedApp[];
  providers: ResolvedProvider[];
  rules: ResolvedRule[];
}

function resolveSecret(value: string, env: Record<string, string | undefined>, where: string): string {
  if (!value.startsWith("env:")) return value;
  const name = value.slice("env:".length);
  const resolved = env[name];
  if (!resolved) throw new Error(`${where}: environment variable ${name} is not set`);
  return resolved;
}

/** Validate a parsed JSON document and resolve every `env:` secret. Throws on anything wrong. */
export function parseInteropConfig(
  raw: unknown,
  env: Record<string, string | undefined> = process.env,
): InteropConfig {
  const parsed = configSchema.parse(raw);
  return {
    apps: parsed.apps.map((a) => ({
      slug: a.slug,
      name: a.name,
      description: a.description ?? null,
      logoUrl: a.logoUrl ?? null,
      clientId: a.clientId,
      clientSecret: resolveSecret(a.clientSecret, env, `apps.${a.slug}.clientSecret`),
      redirectUris: a.redirectUris,
      postLogoutRedirectUris: a.postLogoutRedirectUris,
      webhookUrl: a.webhookUrl ?? null,
      webhookSecret:
        a.webhookSecret == null
          ? null
          : resolveSecret(a.webhookSecret, env, `apps.${a.slug}.webhookSecret`),
      installInGroups: a.installInGroups,
    })),
    providers: parsed.providers.map((p) => ({
      slug: p.slug,
      name: p.name,
      shortName: p.shortName,
      issuer: p.issuer,
      clientId: p.clientId,
      clientSecret: resolveSecret(p.clientSecret, env, `providers.${p.slug}.clientSecret`),
      scopes: Array.isArray(p.scopes) ? p.scopes.join(" ") : p.scopes.trim().split(/\s+/).join(" "),
      badgeClaim: p.badgeClaim ?? null,
      verifyLabel: p.verifyLabel,
      signupLabel: p.signupLabel ?? null,
      webhookSecret:
        p.webhookSecret == null
          ? null
          : resolveSecret(p.webhookSecret, env, `providers.${p.slug}.webhookSecret`),
    })),
    rules: parsed.rules,
  };
}

/**
 * Keep the stored ciphertext when it already decrypts to the wanted value, so
 * a re-run does not rewrite every secret with a fresh IV.
 */
function keepOrEncrypt(stored: string | null | undefined, wanted: string | null): string | null {
  if (wanted == null) return null;
  if (stored) {
    try {
      if (decryptSecret(stored) === wanted) return stored;
    } catch {
      // Unreadable under the current ring: replace it.
    }
  }
  return encryptSecret(wanted);
}

/** `.invalid` (RFC 2606) can never be a deliverable address — as for group bots. */
function botEmailFor(appSlug: string): string {
  return `app-${appSlug}@bots.theta.invalid`;
}

/**
 * The app's `is_bot` account, named after the app: the one the app row points
 * at, else the one with the app's bot address (a run that died between the two
 * writes), else a new one. Shaped like `modules/bots/lifecycle.ts#createGroupBot`.
 */
async function ensureBotAccount(
  ctx: DataContext,
  app: { slug: string; name: string; botUserId: number | null },
): Promise<number> {
  if (app.botUserId != null) {
    await interopRepo.renameBotAccount(ctx, app.botUserId, app.name);
    return app.botUserId;
  }
  const email = botEmailFor(app.slug);
  const created = await authRepo.createUserIfEmailFree(ctx, {
    firstName: app.name,
    lastName: null,
    email,
    passwordHash: null,
    // `active` for the same reason a group bot is: an inactive account is
    // filtered out of the mention picker and author lookups.
    active: true,
    isBot: true,
  });
  const id = created?.id ?? (await authRepo.findUserByEmail(ctx, email))?.id;
  if (id == null) throw new Error(`apps.${app.slug}: could not create its bot account`);
  if (!created) await interopRepo.renameBotAccount(ctx, id, app.name);
  await authRepo.ensureProfile(ctx, id);
  return id;
}

export interface ApplySummary {
  apps: string[];
  providers: string[];
  rules: number;
  installations: number;
  /** One line per app or provider the file names that is switched off (it stays off). */
  warnings: string[];
}

export async function applyInteropConfig(
  ctx: DataContext,
  config: InteropConfig,
): Promise<ApplySummary> {
  const groupRefs = [
    ...new Set([...config.apps.flatMap((a) => a.installInGroups), ...config.rules.map((r) => r.group)]),
  ];
  const groupIds = await interopRepo.findGroupIdsByRefs(ctx, groupRefs);
  const missing = groupRefs.filter((r) => !groupIds.has(r));
  if (missing.length > 0) throw new Error(`unknown group(s): ${missing.join(", ")}`);

  let installations = 0;
  const warnings: string[] = [];
  for (const app of config.apps) {
    const existing = await interopRepo.findConnectedAppBySlug(ctx, app.slug);
    if (existing?.disabledAt) {
      warnings.push(`app ${app.slug} is disabled and stays disabled (interop-admin enable app ${app.slug})`);
    }
    const { id, botUserId } = await interopRepo.upsertConnectedApp(ctx, {
      slug: app.slug,
      name: app.name,
      description: app.description,
      logoUrl: app.logoUrl,
      clientId: app.clientId,
      clientSecretHash: hashClientSecret(app.clientSecret),
      redirectUris: app.redirectUris,
      postLogoutRedirectUris: app.postLogoutRedirectUris,
      webhookUrl: app.webhookUrl,
      webhookSecretEnc: keepOrEncrypt(existing?.webhookSecretEnc, app.webhookSecret),
    });
    const bot = await ensureBotAccount(ctx, { slug: app.slug, name: app.name, botUserId });
    if (bot !== botUserId) await interopRepo.setConnectedAppBot(ctx, id, bot);
    for (const ref of app.installInGroups) {
      const groupId = groupIds.get(ref)!;
      await interopRepo.installConnectedApp(ctx, id, groupId);
      // The bot posts "as the app" into the group, and posting is a member's
      // right (RLS on posts) — as it is for a group bot.
      await interopRepo.ensureBotMembership(ctx, bot, groupId);
      installations += 1;
    }
  }

  const providerIds = new Map<string, number>();
  for (const p of config.providers) {
    const existing = await interopRepo.findVerificationProviderBySlug(ctx, p.slug);
    if (existing?.disabledAt) {
      warnings.push(
        `provider ${p.slug} is disabled and stays disabled (interop-admin enable provider ${p.slug})`,
      );
    }
    const { id } = await interopRepo.upsertVerificationProvider(ctx, {
      slug: p.slug,
      name: p.name,
      shortName: p.shortName,
      issuer: p.issuer,
      clientId: p.clientId,
      clientSecretEnc: keepOrEncrypt(existing?.clientSecretEnc, p.clientSecret)!,
      scopes: p.scopes,
      badgeClaim: p.badgeClaim,
      verifyLabel: p.verifyLabel,
      signupLabel: p.signupLabel,
      webhookSecretEnc: keepOrEncrypt(existing?.webhookSecretEnc, p.webhookSecret),
    });
    providerIds.set(p.slug, id);
  }

  for (const rule of config.rules) {
    let providerId = providerIds.get(rule.provider);
    if (providerId === undefined) {
      providerId = (await interopRepo.findVerificationProviderBySlug(ctx, rule.provider))?.id;
      if (providerId === undefined) throw new Error(`rules: unknown provider ${rule.provider}`);
      providerIds.set(rule.provider, providerId);
    }
    await interopRepo.upsertGroupVerificationRule(ctx, {
      groupId: groupIds.get(rule.group)!,
      providerId,
      kind: rule.kind,
      claimPath: rule.claimPath,
      equals: rule.equals,
    });
  }

  return {
    apps: config.apps.map((a) => a.slug),
    providers: config.providers.map((p) => p.slug),
    rules: config.rules.length,
    installations,
    warnings,
  };
}

// --- Switching off and on ------------------------------------------------------

/**
 * A DISABLED app or provider stops talking to the world, and Theta keeps
 * everything it knows: nothing is deleted, and enabling it again restores it
 * as it was. What each gate does is in ./README.md ("Disabled and removed").
 * Idempotent: disabling twice keeps the first `disabled_at`.
 */
export interface SwitchResult {
  kind: "app" | "provider";
  slug: string;
  disabledAt: Date | null;
}

async function switchApp(ctx: DataContext, slug: string, disabled: boolean): Promise<SwitchResult> {
  const row = await interopRepo.setConnectedAppDisabled(ctx, slug, disabled);
  if (!row) throw new Error(`unknown app: ${slug}`);
  return { kind: "app", ...row };
}

async function switchProvider(ctx: DataContext, slug: string, disabled: boolean): Promise<SwitchResult> {
  const row = await interopRepo.setVerificationProviderDisabled(ctx, slug, disabled);
  if (!row) throw new Error(`unknown provider: ${slug}`);
  return { kind: "provider", ...row };
}

export const disableApp = (ctx: DataContext, slug: string) => switchApp(ctx, slug, true);
export const enableApp = (ctx: DataContext, slug: string) => switchApp(ctx, slug, false);
export const disableProvider = (ctx: DataContext, slug: string) => switchProvider(ctx, slug, true);
export const enableProvider = (ctx: DataContext, slug: string) => switchProvider(ctx, slug, false);

// --- Removing --------------------------------------------------------------------

/**
 * REMOVING CONFIGURATION NEVER REMOVES A PERSON FROM A GROUP — not now, and
 * not on the person's next rules run either. After the rule or provider is
 * gone, each membership the rules made in an affected group
 * (`memberships.source = 'verification'`) is judged against the rules that
 * REMAIN, with the person's live verifications and the rules run's own test
 * (`rulesAdmit`): one that would no longer hold becomes manual
 * (`source = NULL`), so the person stays and no later run can take them out;
 * one that still holds stays the rules' to manage. A group left with no
 * `auto_join` rule therefore turns all of them manual. No member_left or
 * member_joined event is sent, since nobody left.
 *
 * Each remove runs in the caller's transaction; with `dryRun` it runs inside a
 * savepoint that is rolled back (`interopRepo.withDryRun`), so the dry run's
 * counts are the real removal's and nothing is kept.
 *
 * `remove` deletes rows, so an apply of a file that still lists the thing
 * recreates it (a new id; for an app, the same bot account, found by its
 * address).
 */
export interface RemoveOptions {
  dryRun: boolean;
}

export interface RemoveSummary {
  /** "app vores-dn", "rule …" — what was named. */
  target: string;
  dryRun: boolean;
  /** Rows deleted or changed, by table or effect, in the order to print them. */
  counts: Record<string, number>;
  /** Memberships turned manual, per group. */
  madeManual: { groupId: number; name: string; memberships: number }[];
  /**
   * Queued webhook deliveries to the app that will now end unsent (only for
   * `remove app`); null when the queue could not be counted.
   */
  queuedWebhooks?: number | null;
}

/**
 * In each of `groupIds`, turn manual every membership the rules made that the
 * REMAINING rules would no longer admit (see "removing" above). Run after the
 * rule or provider is deleted, so the rules read here are the remaining ones.
 */
async function settleMemberships(
  ctx: DataContext,
  groupIds: number[],
): Promise<RemoveSummary["madeManual"]> {
  const names = await interopRepo.groupNamesByIds(ctx, groupIds);
  const out: RemoveSummary["madeManual"] = [];
  for (const groupId of groupIds) {
    let n: number;
    if (!(await interopRepo.hasAutoJoinRule(ctx, groupId))) {
      n = await interopRepo.makeVerificationMembershipsManual(ctx, groupId);
    } else {
      const rules = await verificationsRepo.rulesForGroups(ctx, [groupId]);
      const members = await interopRepo.verificationMemberIds(ctx, groupId);
      const claims = await interopRepo.liveClaimsForUsers(ctx, members);
      const noLonger = members.filter((u) => !rulesAdmit(rules, claims.get(u) ?? new Map()));
      n = await interopRepo.makeVerificationMembershipsManual(ctx, groupId, noLonger);
    }
    if (n > 0) out.push({ groupId, name: names.get(groupId) ?? String(groupId), memberships: n });
  }
  return out;
}

async function appBySlug(ctx: DataContext, slug: string) {
  const app = await interopRepo.findConnectedAppBySlug(ctx, slug);
  if (!app) throw new Error(`unknown app: ${slug}`);
  return app;
}

async function providerBySlug(ctx: DataContext, slug: string) {
  const provider = await interopRepo.findVerificationProviderBySlug(ctx, slug);
  if (!provider) throw new Error(`unknown provider: ${slug}`);
  return provider;
}

async function groupByRef(ctx: DataContext, ref: string): Promise<number> {
  const id = (await interopRepo.findGroupIdsByRefs(ctx, [ref])).get(ref);
  if (id === undefined) throw new Error(`unknown group: ${ref}`);
  return id;
}

/**
 * `remove app <slug>`: the `connected_apps` row (installations, consents,
 * cards and `app_posts` follow by foreign key; its posts keep their text and
 * lose `via_app_id`), everything oidc-provider holds for its client, and its
 * bot's memberships. The bot account stays: it authored posts. Webhook jobs
 * already queued end unsent (`runAppWebhookJob` finds no app).
 */
export async function removeApp(
  ctx: DataContext,
  slug: string,
  opts: RemoveOptions,
): Promise<RemoveSummary> {
  return interopRepo.withDryRun(ctx, opts.dryRun, async (ctx) => {
    const app = await appBySlug(ctx, slug);
    const dependents = await interopRepo.countConnectedAppDependents(ctx, app.id);
    const queuedWebhooks = await interopRepo.countQueuedAppWebhookJobs(ctx, {
      appId: app.id,
      queue: QUEUES.appWebhook,
      schema: config().PGBOSS_SCHEMA,
    });
    const oidc = await interopRepo.deleteOidcPayloadsForClient(ctx, app.clientId);
    const botMemberships =
      app.botUserId == null ? 0 : await interopRepo.deleteBotMemberships(ctx, app.botUserId);
    await interopRepo.deleteConnectedApp(ctx, app.id);
    return {
      target: `app ${slug}`,
      dryRun: opts.dryRun,
      counts: {
        connected_apps: 1,
        connected_app_groups: dependents.installations,
        connected_app_consents: dependents.consents,
        app_cards: dependents.cards,
        app_posts: dependents.appPosts,
        "posts (via_app_id set to NULL)": dependents.viaPosts,
        "oidc_payloads (tokens, codes, grants)": oidc.tokens,
        "oidc_payloads (interactions)": oidc.interactions,
        "oidc_payloads (sessions: the app's authorization dropped)": oidc.sessions,
        "memberships (the bot's)": botMemberships,
      },
      madeManual: [],
      queuedWebhooks,
    };
  });
}

/**
 * `remove install <app> <group>`: the installation and the bot's membership
 * there. The app can no longer post into the group (the App API 404s a group
 * it is not installed in); its posts and cards there stay.
 */
export async function removeInstall(
  ctx: DataContext,
  appSlug: string,
  groupRef: string,
  opts: RemoveOptions,
): Promise<RemoveSummary> {
  return interopRepo.withDryRun(ctx, opts.dryRun, async (ctx) => {
    const app = await appBySlug(ctx, appSlug);
    const groupId = await groupByRef(ctx, groupRef);
    if (!(await interopRepo.uninstallConnectedApp(ctx, app.id, groupId))) {
      throw new Error(`app ${appSlug} is not installed in group ${groupRef}`);
    }
    const botMemberships =
      app.botUserId == null ? 0 : await interopRepo.deleteBotMemberships(ctx, app.botUserId, groupId);
    return {
      target: `install ${appSlug} ${groupRef}`,
      dryRun: opts.dryRun,
      counts: { connected_app_groups: 1, "memberships (the bot's)": botMemberships },
      madeManual: [],
    };
  });
}

/**
 * `remove rule <group> <provider> <kind> <claimPath>`: the rule, and then
 * every membership the rules made in the group that the remaining rules would
 * no longer admit turns manual (all of them when no `auto_join` rule is left).
 */
export async function removeRule(
  ctx: DataContext,
  rule: { group: string; provider: string; kind: "require" | "auto_join"; claimPath: string },
  opts: RemoveOptions,
): Promise<RemoveSummary> {
  return interopRepo.withDryRun(ctx, opts.dryRun, async (ctx) => {
    const groupId = await groupByRef(ctx, rule.group);
    const provider = await providerBySlug(ctx, rule.provider);
    const found = await interopRepo.findGroupVerificationRule(ctx, {
      groupId,
      providerId: provider.id,
      kind: rule.kind,
      claimPath: rule.claimPath,
    });
    const target = `rule ${rule.group} ${rule.provider} ${rule.kind} ${rule.claimPath}`;
    if (!found) throw new Error(`unknown ${target}`);
    await interopRepo.deleteGroupVerificationRule(ctx, found.id);
    const madeManual = await settleMemberships(ctx, [groupId]);
    return {
      target,
      dryRun: opts.dryRun,
      counts: {
        group_verification_rules: 1,
        "memberships (made manual)": madeManual.reduce((n, g) => n + g.memberships, 0),
      },
      madeManual,
    };
  });
}

/**
 * `remove provider <slug>`: the provider (its verifications and rules follow
 * by foreign key), and then the same settling as `removeRule` in every group
 * that had one of its rules — judged without this provider's verifications,
 * which went with it.
 */
export async function removeProvider(
  ctx: DataContext,
  slug: string,
  opts: RemoveOptions,
): Promise<RemoveSummary> {
  return interopRepo.withDryRun(ctx, opts.dryRun, async (ctx) => {
    const provider = await providerBySlug(ctx, slug);
    const dependents = await interopRepo.countVerificationProviderDependents(ctx, provider.id);
    await interopRepo.deleteVerificationProvider(ctx, provider.id);
    const madeManual = await settleMemberships(ctx, dependents.ruleGroupIds);
    return {
      target: `provider ${slug}`,
      dryRun: opts.dryRun,
      counts: {
        verification_providers: 1,
        user_verifications: dependents.verifications,
        "user_verifications (of which live)": dependents.liveVerifications,
        group_verification_rules: dependents.rules,
        "memberships (made manual)": madeManual.reduce((n, g) => n + g.memberships, 0),
      },
      madeManual,
    };
  });
}

// --- The command line --------------------------------------------------------------

export const USAGE = `usage:
  interop-admin <config.json>                                     apply (unchanged; still the default form)
  interop-admin disable app <slug>      | disable provider <slug>
  interop-admin enable  app <slug>      | enable  provider <slug>
  interop-admin remove  app <slug>                         [--yes]
  interop-admin remove  provider <slug>                    [--yes]
  interop-admin remove  install <app-slug> <group-ref>     [--yes]
  interop-admin remove  rule <group-ref> <provider-slug> <require|auto_join> <claimPath> [--yes]`;

export type AdminCommand =
  | { command: "apply"; path: string }
  | { command: "disable" | "enable"; target: "app" | "provider"; slug: string }
  | { command: "remove"; target: "app" | "provider"; slug: string; yes: boolean }
  | { command: "remove"; target: "install"; appSlug: string; groupRef: string; yes: boolean }
  | {
      command: "remove";
      target: "rule";
      groupRef: string;
      providerSlug: string;
      kind: "require" | "auto_join";
      claimPath: string;
      yes: boolean;
    };

/**
 * `tools/interop-admin.ts`'s argv (without node and the script), or null for
 * a command line that is not one of `USAGE`'s. `--yes` is taken anywhere, and
 * only by `remove`.
 */
export function parseAdminArgs(argv: string[]): AdminCommand | null {
  const yes = argv.includes("--yes");
  const args = argv.filter((a) => a !== "--yes");
  const [command, target, ...rest] = args;
  if (args.length === 1 && command && !command.startsWith("-") && !yes) {
    if (["disable", "enable", "remove"].includes(command)) return null;
    return { command: "apply", path: command };
  }
  if ((command === "disable" || command === "enable") && !yes) {
    if ((target === "app" || target === "provider") && rest.length === 1) {
      return { command, target, slug: rest[0]! };
    }
    return null;
  }
  if (command !== "remove") return null;
  if ((target === "app" || target === "provider") && rest.length === 1) {
    return { command, target, slug: rest[0]!, yes };
  }
  if (target === "install" && rest.length === 2) {
    return { command, target, appSlug: rest[0]!, groupRef: rest[1]!, yes };
  }
  if (target === "rule" && rest.length === 4) {
    const [groupRef, providerSlug, kind, claimPath] = rest as [string, string, string, string];
    if (kind !== "require" && kind !== "auto_join") return null;
    return { command, target, groupRef, providerSlug, kind, claimPath, yes };
  }
  return null;
}

/**
 * The interop registry — connected apps (with their bot accounts and group
 * installations), verification providers and group verification rules — from
 * the command line. The commands and the file format are in
 * src/modules/interop/README.md; the work is in src/modules/interop/admin.ts,
 * and this file only reads argv and prints.
 *
 *   pnpm interop:admin <config.json>                 apply a file (idempotent)
 *   pnpm interop:admin disable|enable app|provider <slug>
 *   pnpm interop:admin remove app|provider <slug> [--yes]
 *   pnpm interop:admin remove install <app-slug> <group-ref> [--yes]
 *   pnpm interop:admin remove rule <group-ref> <provider-slug> <require|auto_join> <claimPath> [--yes]
 *
 * `remove` without `--yes` is a dry run: it prints what it would delete and
 * changes nothing. Secrets in a config file may be literals or `env:NAME`.
 * Everything runs on the OWNER connection (DATABASE_ADMIN_URL), in one
 * transaction: the registry's write policies admit platform admins only, and
 * an operator's tool has no viewer.
 */
import { readFileSync } from "node:fs";
import { notificationsRepo } from "../src/data/index.ts";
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
  USAGE,
  type AdminCommand,
  type RemoveSummary,
  type SwitchResult,
} from "../src/modules/interop/admin.ts";

const command = parseAdminArgs(process.argv.slice(2));
if (!command) {
  console.error(USAGE);
  process.exit(1);
}

function printSwitch(r: SwitchResult): void {
  console.log(
    `interop-admin: ${r.kind} ${r.slug} is ` +
      (r.disabledAt ? `disabled (since ${r.disabledAt.toISOString()})` : "enabled"),
  );
}

function printRemoval(s: RemoveSummary): void {
  console.log(`interop-admin: remove ${s.target}${s.dryRun ? " (dry run)" : ""}`);
  const width = Math.max(...Object.keys(s.counts).map((k) => k.length));
  for (const [what, n] of Object.entries(s.counts)) console.log(`  ${what.padEnd(width)}  ${n}`);
  for (const g of s.madeManual) {
    console.log(`  made manual in ${g.name} (${g.groupId}): ${g.memberships} membership(s)`);
  }
  if (s.queuedWebhooks !== undefined) {
    console.log(
      `  queued webhook deliveries that will end unsent: ${s.queuedWebhooks ?? "could not be counted"}`,
    );
  }
  console.log(s.dryRun ? "dry run — pass --yes to apply" : "done");
}

async function run(cmd: AdminCommand): Promise<void> {
  if (cmd.command === "apply") {
    const config = parseInteropConfig(JSON.parse(readFileSync(cmd.path, "utf8")));
    const summary = await notificationsRepo.withSystemData((ctx) => applyInteropConfig(ctx, config));
    for (const w of summary.warnings) console.warn(`interop-admin: warning: ${w}`);
    console.log(
      `interop-admin: apps [${summary.apps.join(", ")}], providers [${summary.providers.join(", ")}], ` +
        `${summary.rules} rule(s), ${summary.installations} installation(s)`,
    );
    return;
  }
  if (cmd.command === "disable" || cmd.command === "enable") {
    const fn =
      cmd.target === "app"
        ? cmd.command === "disable" ? disableApp : enableApp
        : cmd.command === "disable" ? disableProvider : enableProvider;
    printSwitch(await notificationsRepo.withSystemData((ctx) => fn(ctx, cmd.slug)));
    return;
  }
  const opts = { dryRun: !cmd.yes };
  const summary = await notificationsRepo.withSystemData((ctx) => {
    switch (cmd.target) {
      case "app":
        return removeApp(ctx, cmd.slug, opts);
      case "provider":
        return removeProvider(ctx, cmd.slug, opts);
      case "install":
        return removeInstall(ctx, cmd.appSlug, cmd.groupRef, opts);
      case "rule":
        return removeRule(
          ctx,
          { group: cmd.groupRef, provider: cmd.providerSlug, kind: cmd.kind, claimPath: cmd.claimPath },
          opts,
        );
    }
  });
  printRemoval(summary);
}

let exitCode = 0;
try {
  await run(command);
} catch (err) {
  console.error(`interop-admin: ${err instanceof Error ? err.message : String(err)}`);
  exitCode = 1;
} finally {
  await notificationsRepo.closeSystemData();
}
process.exit(exitCode);

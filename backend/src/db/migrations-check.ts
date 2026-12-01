import { readdirSync } from "node:fs";
import { sql } from "drizzle-orm";
import { adminClient } from "./client.ts";

const MIGRATIONS_FOLDER = "./drizzle";

/**
 * Refuses to serve a dev box whose schema is behind its checkout.
 *
 * THE FAILURE THIS REPLACES. `git pull` brings code that selects a column the
 * database has not got yet, nothing runs the migrator, and the first request
 * to touch that column answers **500** with a `DrizzleQueryError` whose real
 * cause — `column groups.documents_who_can_upload does not exist` — sits at the
 * very END of a message that opens with the full SQL. On 2026-09-16 that read
 * as "my groups and posts are gone" and got diagnosed as a stale corpus; it
 * was two unapplied migrations (0055, 0056).
 *
 * DEVELOPMENT ONLY, and deliberately so. Under systemd the ordering in
 * `theta-dev-migrate.service` already makes this unreachable — the migrator is
 * a `Requires=`/`Before=` dependency, so a failed migration stops the backend
 * before it binds a port. This check is for the path systemd does not cover:
 * `pnpm dev` run by hand. Confining it to development also keeps an ADMIN
 * connection — which is what reading `drizzle.__drizzle_migrations` costs,
 * since `theta_app` has no rights on that schema — off the production boot
 * path entirely.
 *
 * It EXITS rather than warning. A schema-behind app has no working subset to
 * degrade to, which is what separates this from `checkMitidAtBoot`: that one
 * turns off one endpoint and serves the rest.
 */
export async function checkMigrationsAtBoot(log: {
  info(msg: string): void;
  error(obj: object, msg: string): void;
}): Promise<void> {
  // Development only — not `!== "production"`. Under NODE_ENV=test the suite
  // boots the app repeatedly and manages its own schema; an admin connection
  // and a `process.exit` on every boot is not a trade a test run should make.
  if (process.env.NODE_ENV !== "development") return;

  let onDisk: number;
  try {
    onDisk = readdirSync(MIGRATIONS_FOLDER).filter((f) => f.endsWith(".sql")).length;
  } catch {
    // No `drizzle/` next to the process — a packaged build, or cwd is not the
    // backend. Nothing to compare against, so there is nothing to assert.
    return;
  }

  const { sql: client, db } = adminClient();
  let applied: number;
  try {
    const rows = await db.execute<{ n: string }>(
      sql`select count(*)::text as n from drizzle.__drizzle_migrations`,
    );
    applied = Number(rows[0]?.n ?? 0);
  } catch (err) {
    // A box that cannot be checked is not a box that is behind. Say so and
    // carry on rather than inventing a reason to refuse to boot.
    log.error({ err }, "could not read drizzle.__drizzle_migrations — migration check skipped");
    return;
  } finally {
    await client.end();
  }

  if (applied >= onDisk) {
    log.info(`schema current (${applied}/${onDisk} migrations)`);
    return;
  }

  log.error(
    { onDisk, applied, pending: onDisk - applied },
    `SCHEMA IS BEHIND: ${applied} of ${onDisk} migrations applied. ` +
      "Run: cd backend && pnpm db:migrate",
  );
  process.exit(1);
}

/**
 * `pnpm db:seed`         — fill an empty local database with test data.
 * `pnpm db:seed:reset`   — empty a database this script filled, and fill it again.
 *
 * Reads `backend/.env`. See `seed.ts` for what it refuses and why.
 */
import postgres from "postgres";
import { buildServer } from "../../src/server.ts";
import { PASSWORD, USERS } from "./data.ts";
import { SeedRefused, seedLocal } from "./seed.ts";

const url = process.env.DATABASE_ADMIN_URL;
if (!url) {
  console.error("DATABASE_ADMIN_URL is not set. Run it from backend/ with a .env (cp .env.example .env).");
  process.exit(1);
}

const admin = postgres(url, { max: 1, prepare: false, onnotice: () => {} });
let exitCode = 0;
try {
  const app = await buildServer();
  await app.ready();
  try {
    const s = await seedLocal(app, admin, [url, process.env.DATABASE_URL ?? url], { reset: process.argv.includes("--reset") });
    console.log(
      `Test data ready: ${s.users} people, ${s.groups} groups, ${s.posts} posts, ` +
        `${s.events} events, ${s.conversations} conversations.\n` +
        `Log in as ${USERS.mette.email} (or any other *@theta.test) with the password ${PASSWORD}.`,
    );
  } finally {
    await app.close();
  }
} catch (error) {
  if (error instanceof SeedRefused) {
    console.error(`Nothing was changed. ${error.message}`);
  } else {
    console.error(error);
  }
  exitCode = 1;
} finally {
  await admin.end();
}
process.exit(exitCode);

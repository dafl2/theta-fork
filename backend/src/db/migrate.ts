import { migrate } from "drizzle-orm/postgres-js/migrator";
import { adminClient } from "./client.ts";

/**
 * Applies every pending migration as the ADMIN role (table owner, BYPASSRLS).
 * Run with: pnpm db:migrate
 */
const { sql, db } = adminClient();

try {
  await migrate(db, { migrationsFolder: "./drizzle" });
  console.log("migrations applied");
} finally {
  await sql.end();
}

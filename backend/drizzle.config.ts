import { defineConfig } from "drizzle-kit";

/**
 * drizzle-kit always talks to the database as the ADMIN role: it owns the
 * tables and holds BYPASSRLS, so a migration is never filtered by the very
 * policies it is installing.
 */
export default defineConfig({
  dialect: "postgresql",
  schema: "./src/db/schema/index.ts",
  out: "./drizzle",
  casing: "snake_case",
  dbCredentials: {
    url:
      process.env.DATABASE_ADMIN_URL ??
      "postgres://theta:theta@127.0.0.1:5432/theta_stage",
  },
  verbose: true,
  strict: true,
});

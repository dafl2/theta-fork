import { readFileSync } from "node:fs";

/**
 * TLS TO POSTGRES, VERIFIED. CNPG serves TLS with its own CA; the Deployment
 * mounts that CA and names it in `DATABASE_CA_FILE`, and every connection this
 * process opens — request pool, admin pool, pg-boss — verifies the server
 * against it (host name included). The server side refuses plaintext too
 * (`hostnossl … reject` in the CNPG Cluster), so a misconfiguration fails
 * loudly rather than quietly falling back.
 *
 * Read from `process.env` directly, like the rest of src/db/client.ts: the
 * pools open at import time, before `config()` is safe to call.
 */
export type DatabaseSsl = false | { ca: string; rejectUnauthorized: true };

export function databaseSsl(env: NodeJS.ProcessEnv = process.env): DatabaseSsl {
  const file = env.DATABASE_CA_FILE;
  if (!file) return false;
  return { ca: readFileSync(file, "utf8"), rejectUnauthorized: true };
}

/**
 * Seed a known test account into the port-stage database.
 *
 * The port stage runs against the migrated corpus, whose accounts all carry
 * legacy Discourse PBKDF2 hashes whose plaintexts nobody has. `/theta/signup`
 * requires an invite token, so there is no self-service way in either. This
 * writes one argon2id account directly so the stage can be logged into, both
 * by a human comparing the two versions and by the e2e suite.
 *
 * Idempotent: re-running updates the password rather than creating a duplicate.
 *
 *   node --experimental-strip-types tools/seed-portstage-user.ts <email> <password> [name]
 */
import { sql } from "drizzle-orm";
import { db } from "../src/db/client.ts";
import { hashPassword } from "../src/auth/password.ts";

const [email, plaintext, nameArg] = process.argv.slice(2);

if (!email || !plaintext) {
  console.error("usage: seed-portstage-user.ts <email> <password> [name]");
  process.exit(1);
}

// No handle argument: an account is an id, a name and an email (O-22).
const name = nameArg ?? "Port Tester";

const hash = await hashPassword(plaintext);

const existing = await db.execute(
  sql`SELECT id FROM users WHERE lower(email) = lower(${email}) LIMIT 1`,
);

if (existing.length > 0) {
  const row = existing[0] as { id: string };
  await db.execute(sql`
    UPDATE users
       SET password_hash = ${hash},
           password_algorithm = 'argon2id',
           legacy_password_salt = NULL,
           legacy_password_iterations = NULL,
           password_changed_at = now(),
           active = true,
           staged = false,
           suspended_at = NULL,
           suspended_till = NULL,
           deleted_at = NULL
     WHERE id = ${row.id}
  `);
  console.log(`updated existing user id=${row.id} <${email}>`);
} else {
  const inserted = await db.execute(sql`
    INSERT INTO users (name, email,
                       password_algorithm, password_hash, password_changed_at,
                       active, staged, admin, moderator)
    VALUES (${name}, ${email},
            'argon2id', ${hash}, now(),
            true, false, false, false)
    RETURNING id
  `);
  const row = inserted[0] as { id: string };
  console.log(`created user ${name} (id=${row.id}) <${email}>`);
}

process.exit(0);

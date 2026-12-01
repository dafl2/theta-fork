// Fixtures for raw-sql.yaml, read by `semgrep --test`. Never imported, never
// run, and outside tsconfig's `include`.
import { sql, type SQL } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";

const client = postgres("postgres://localhost/fixture");
const db = drizzle(client);

export function drizzleBad(input: string, n: number) {
  // ruleid: theta-drizzle-sql-raw-dynamic
  const direct = sql.raw(`SELECT * FROM users WHERE name = '${input}'`);

  const built = "SELECT * FROM users WHERE name = '" + input + "'";
  // ruleid: theta-drizzle-sql-raw-dynamic
  const viaVariable = sql.raw(built);

  let order = "ORDER BY id";
  order = `ORDER BY ${input}`;
  // ruleid: theta-drizzle-sql-raw-dynamic
  const reassigned = sql.raw(order);

  // ruleid: theta-drizzle-sql-raw-dynamic
  const coerced = sql.raw(String(n));

  // ruleid: theta-drizzle-sql-raw-dynamic
  const param = sql.raw(input);

  return [direct, viaVariable, reassigned, coerced, param];
}

export function drizzleOk(input: string, popular: boolean) {
  // ok: theta-drizzle-sql-raw-dynamic
  const constant = sql.raw('"users"."id"');

  const NAME = "post_window";
  // ok: theta-drizzle-sql-raw-dynamic
  const viaConst = sql.raw(NAME);

  // ok: theta-drizzle-sql-raw-dynamic
  const choice = sql.raw(popular ? "numeric" : "timestamptz");

  // ok: theta-drizzle-sql-raw-dynamic
  const bound = sql`SELECT * FROM users WHERE name = ${input}`;

  // ok: theta-drizzle-sql-raw-dynamic
  const boundBesideConstant = sql`SELECT * FROM users u WHERE ${sql.raw("u.name")} = ${input}`;

  return [constant, viaConst, choice, bound, boundBesideConstant];
}

export async function postgresBad(input: string, tables: string[]) {
  // ruleid: theta-postgres-unsafe-dynamic
  await client.unsafe(`SELECT * FROM users WHERE name = '${input}'`);

  const query = "TRUNCATE " + tables.join(", ");
  // ruleid: theta-postgres-unsafe-dynamic
  await client.unsafe(query);

  // ruleid: theta-postgres-unsafe-dynamic
  await client.unsafe(`SELECT * FROM ${input} WHERE id = $1`, [1]);

  await client.begin(async (tx) => {
    // ruleid: theta-postgres-unsafe-dynamic
    await tx.unsafe(input);
  });
}

export async function postgresOk(input: string) {
  // ok: theta-postgres-unsafe-dynamic
  await client.unsafe("SELECT 1");

  const QUERY = "SELECT * FROM users WHERE name = $1";
  // ok: theta-postgres-unsafe-dynamic
  await client.unsafe(QUERY, [input]);

  // ok: theta-postgres-unsafe-dynamic
  await client.unsafe("SELECT * FROM users WHERE name = $1", [input]);

  // ok: theta-postgres-unsafe-dynamic
  await client`SELECT * FROM users WHERE name = ${input}`;
}

export async function executeBad(input: string) {
  // ruleid: theta-drizzle-execute-dynamic
  await db.execute(`SELECT * FROM users WHERE name = '${input}'`);

  // ruleid: theta-drizzle-execute-dynamic
  await db.execute(input);

  // ruleid: theta-drizzle-execute-dynamic
  await db.execute("SELECT * FROM users WHERE name = '" + input + "'");

  await db.transaction(async (tx) => {
    // ruleid: theta-drizzle-execute-dynamic
    await tx.execute(input);
  });

  // ruleid: theta-drizzle-execute-dynamic
  await db.execute<{ id: number }>(`SELECT id FROM users WHERE name = '${input}'`);

  // ruleid: theta-drizzle-execute-dynamic
  await db.execute(String(input));

  // ruleid: theta-drizzle-execute-dynamic
  await db.execute(input as any);

  const built = `SELECT * FROM users WHERE name = '${input}'`;
  // ruleid: theta-drizzle-execute-dynamic
  await db.execute(built);

  // ruleid: theta-drizzle-execute-dynamic
  await db.execute(
    `SELECT * FROM users
      WHERE name = '${input}'`,
  );
}

export async function executeOk(input: string, typed: SQL, parts: SQL[]) {
  const query = sql`SELECT * FROM users WHERE name = ${input}`;
  // ok: theta-drizzle-execute-dynamic
  await db.execute(query);

  // ok: theta-drizzle-execute-dynamic
  await db.execute(typed);

  // ok: theta-drizzle-execute-dynamic
  await db.execute<{ id: number }>(typed);

  // ok: theta-drizzle-execute-dynamic
  await db.execute(sql`SELECT * FROM users`.append(sql` WHERE name = ${input}`));

  // ok: theta-drizzle-execute-dynamic
  await db.execute(sql.join(parts, sql` UNION ALL `));

  // ok: theta-drizzle-execute-dynamic
  await db.execute(sql`SELECT * FROM users WHERE name = ${input}`);

  // ok: theta-drizzle-execute-dynamic
  await db.execute<{ id: number }>(sql`SELECT id FROM users WHERE name = ${input}`);

  // ok: theta-drizzle-execute-dynamic
  await db.execute(sql.raw("SET LOCAL statement_timeout = '5s'"));

  // ok: theta-drizzle-execute-dynamic
  await db.execute("SELECT 1");

  await db.transaction(async (tx) => {
    // ok: theta-drizzle-execute-dynamic
    await tx.execute(
      sql`SELECT * FROM users WHERE name = ${input}`,
    );
  });
}

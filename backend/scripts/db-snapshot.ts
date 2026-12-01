/**
 * RE-RECORD `drizzle/meta/<latest>_snapshot.json` FROM `src/db/schema/`.
 *
 *   pnpm db:snapshot          # write it
 *   pnpm db:snapshot --check  # fail if it is stale (what the suite runs)
 *
 * WHY THIS EXISTS — OSO-475. `drizzle-kit generate` does not read the database
 * and does not read the migrations: it diffs `src/db/schema/*.ts` against the
 * LAST snapshot in `drizzle/meta/`, and emits the DDL that would turn one into
 * the other. Migrations 0003 onward are hand-written (see README, "Migrations
 * are hand-written"), and a hand-written migration writes no snapshot — so the
 * recorded state stopped at 0020 while the schema kept moving. `db:generate`
 * then offered to drop `users.username` a second time (0023 had already
 * dropped it) and to re-create `feedback_uploads` (0019 had already created
 * it), because as far as the recorded state was concerned neither had
 * happened. The output looked like an ordinary migration.
 *
 * So: after a hand-written migration, run this. It writes the snapshot for the
 * journal's LAST entry, which is where drizzle-kit will look next time, and it
 * writes nothing else — no SQL, no journal entry, no database connection.
 *
 * It is deliberately NOT a description of the database. It is a description of
 * `src/db/schema/*.ts`, which is what drizzle-kit compares against. The two
 * agreeing is a separate claim, and `test/schema-drift.test.ts` is what proves
 * it by building both and comparing them.
 */
import { randomUUID } from "node:crypto";
import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { argv } from "node:process";
import { pathToFileURL } from "node:url";
import { generateDrizzleJson } from "drizzle-kit/api";
import * as schema from "../src/db/schema/index.ts";

const META = "drizzle/meta";

type Journal = { entries: { idx: number; tag: string }[] };
type Snapshot = Record<string, unknown> & {
  id: string;
  prevId: string;
  _meta?: unknown;
};

/** The snapshot files, in the order drizzle-kit sorts them (lexicographic). */
function snapshotFiles(): string[] {
  return readdirSync(META)
    .filter((f) => !f.startsWith("_") && f.endsWith("_snapshot.json"))
    .sort();
}

/**
 * The snapshot drizzle-kit would diff against, serialised the way its own
 * `writeResult` serialises one: `id` and `prevId` first, `_meta` last, two-space
 * JSON and no trailing newline. Byte-compatible on purpose — a snapshot this
 * writes and a snapshot `drizzle-kit generate` writes have to be the same file.
 */
function build(): { file: string; json: string } {
  const journal = JSON.parse(readFileSync(join(META, "_journal.json"), "utf8")) as Journal;
  const last = journal.entries.at(-1);
  if (!last) throw new Error(`${META}/_journal.json has no entries`);
  const prefix = last.tag.split("_")[0];
  const file = join(META, `${prefix}_snapshot.json`);

  const existing = snapshotFiles();
  const target = `${prefix}_snapshot.json`;
  const previous = existing.filter((f) => f < target).at(-1);
  const prevId = previous
    ? (JSON.parse(readFileSync(join(META, previous), "utf8")) as Snapshot).id
    : undefined;

  // Keep our own id — and `_meta`, which records the renames the migration that
  // owns this snapshot performed — stable across re-runs, so re-recording an
  // unchanged schema is a no-op in git rather than a uuid churn, and so
  // re-running this over a snapshot `db:generate` wrote does not erase what
  // only `db:generate` knows.
  const written = existing.includes(target)
    ? (JSON.parse(readFileSync(file, "utf8")) as Snapshot)
    : undefined;
  // Only the newest snapshot is kept in the tree (older ones were pruned before
  // open-sourcing; drizzle-kit only ever reads the last). Re-recording it finds
  // no predecessor on disk, so keep the prevId it already carries.
  const prevIdKept = prevId ?? written?.prevId;
  const id = written?.id ?? randomUUID();
  const meta = written?._meta ?? { columns: {}, schemas: {}, tables: {} };

  // `undefined` schemaFilters and "snake_case" mirror drizzle.config.ts and
  // what the CLI passes; anything else records a different schema than the one
  // `drizzle-kit generate` will compare against.
  const serialized = generateDrizzleJson(schema, prevIdKept, undefined, "snake_case");
  const {
    id: _id,
    prevId: _prevId,
    _meta: _ignored,
    ...rest
  } = serialized as unknown as Snapshot;
  const toSave = {
    id,
    prevId: prevIdKept ?? (serialized as unknown as Snapshot).prevId,
    ...rest,
    _meta: meta,
  };
  return { file, json: JSON.stringify(toSave, null, 2) };
}

/** The CLI. Importing this module (test/schema-drift.test.ts does) runs nothing. */
function main(): void {
  const { file, json } = build();
  const check = argv.includes("--check");
  let current: string | null;
  try {
    current = readFileSync(file, "utf8");
  } catch {
    current = null;
  }

  if (current === json) {
    console.log(`${file} is current`);
    return;
  }
  if (check) {
    console.error(
      `${file} does not match src/db/schema.\n\n` +
        "drizzle-kit would diff the schema against a state that is not the one\n" +
        "the migrations produce, and emit DDL built on that false premise.\n" +
        "Run `pnpm db:snapshot` and commit the result.",
    );
    process.exit(1);
  }
  writeFileSync(file, json);
  console.log(`${current === null ? "wrote" : "updated"} ${file}`);
}

if (argv[1] && import.meta.url === pathToFileURL(argv[1]).href) main();

export { build };

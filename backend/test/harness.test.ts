import { afterAll, describe, expect, it } from "vitest";
import { admin, closeFactories, createGroup, createUser } from "./factories.ts";

/**
 * Proves the harness itself: that `pnpm test` really did create a fresh
 * database, really applied both migrations to it, and that it is NOT one of
 * the databases this host cannot afford to lose.
 *
 * A test suite that silently ran against `discourse_development` would be
 * worse than no test suite, so the guard is a test, not a comment.
 */
afterAll(async () => {
  await closeFactories();
});

describe("test harness", () => {
  it("runs against a disposable database, never a real one", async () => {
    const [row] = await admin<{ db: string }[]>`SELECT current_database() AS db`;
    expect(row?.db).toMatch(/^theta_test_/);
    expect(row?.db).not.toBe("discourse_development");
    expect(row?.db).not.toBe("theta_stage");
  });

  it("applied every migration", async () => {
    const [tables] = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM pg_class c
      JOIN pg_namespace ns ON ns.oid = c.relnamespace
      WHERE ns.nspname = 'public' AND c.relkind = 'r'`;
    // A FLOOR, not an exact count — the schema grows, and a test that had to
    // be edited for every new table would just be edited without being read.
    // It moves DOWN too: ruling O-23 dropped three tables in one migration.
    expect(tables?.n).toBeGreaterThanOrEqual(40);

    // The hand-written migration is the one drizzle-kit cannot regenerate, so
    // assert its output specifically rather than trusting the count.
    const secured = await admin<{ relname: string; forced: boolean }[]>`
      SELECT relname, relforcerowsecurity AS forced FROM pg_class
      WHERE relname IN ('groups','posts','post_attachments','conversations','messages')
        AND relrowsecurity
      ORDER BY relname`;
    expect(secured.map((r) => r.relname)).toEqual([
      "conversations",
      "groups",
      "messages",
      "post_attachments",
      "posts",
    ]);
    expect(secured.every((r) => r.forced)).toBe(true);
  });

  it("stores enum labels the wire contract already emits", async () => {
    const labels = await admin<{ label: string }[]>`
      SELECT e.enumlabel AS label FROM pg_enum e
      JOIN pg_type t ON t.oid = e.enumtypid
      WHERE t.typname = 'privacy_level' ORDER BY e.enumsortorder`;
    expect(labels.map((l) => l.label)).toEqual([
      "public_group",
      "private_group",
      "secret_group",
    ]);
  });

  it("seeds through factories", async () => {
    const user = await createUser({ name: "Test Testesen" });
    const group = await createGroup({ privacyLevel: "private_group" });
    expect(user.id).toBeGreaterThan(0);
    expect(group.id).toBeGreaterThan(0);
  });

  it("enforces the three-level sub-group invariant in the database (OSO-1375)", async () => {
    const root = await createGroup();
    const child = await createGroup({ parentId: root.id });
    const grandchild = await createGroup({ parentId: child.id });
    await expect(
      createGroup({ parentId: grandchild.id }),
    ).rejects.toThrow(/deeper than 3 levels/);
  });
});

import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
} from "./factories.ts";

/**
 * effective_memberships — THE MATERIALISATION, AND THAT IT IS NEVER STALE
 *
 * `drizzle/0010` answers "what is this viewer to this group?" once, for both
 * the application layer and the RLS policies. It is a TABLE loaded from the
 * view `effective_memberships_source` by triggers, not a `MATERIALIZED VIEW`,
 * precisely because a refresh cadence would be a staleness window on an
 * access-control predicate — an expelled member reading a private group until
 * the next refresh.
 *
 * That claim is only worth what it is tested at, so this file asserts:
 *
 *   1. DRIFT: the table equals the view, row for row, in both directions —
 *      after every kind of write below. This is what makes "the rule is
 *      written once" true rather than aspirational.
 *   2. IMMEDIACY: a revocation is visible to the very next read, with no
 *      refresh in between.
 *   3. THE G4 CLOSURE: a PARENT group's admin can read a private sub-group's
 *      posts through the unprivileged connection — the thing that used to
 *      depend on which table the read went through.
 */

const APP_URL =
  process.env.DATABASE_URL ??
  "postgres://theta_app:theta_app@127.0.0.1:5432/theta_stage";
const app = postgres(APP_URL, { max: 1, prepare: false });

afterAll(async () => {
  await app.end();
  await closeFactories();
});

/** Run a query on the UNPRIVILEGED connection with the RLS viewer pinned. */
async function asViewer<T>(
  viewerId: number | null,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${viewerId == null ? "" : String(viewerId)}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

/**
 * The whole point, in one assertion: whatever just happened, the table still
 * says exactly what the view says.
 */
async function expectNoDrift(): Promise<void> {
  const rows = await admin<{ side: string; user_id: number; group_id: number }[]>`
    SELECT 'table-only' AS side, user_id, group_id FROM (
      SELECT * FROM effective_memberships
      EXCEPT SELECT * FROM effective_memberships_source
    ) a
    UNION ALL
    SELECT 'view-only' AS side, user_id, group_id FROM (
      SELECT * FROM effective_memberships_source
      EXCEPT SELECT * FROM effective_memberships
    ) b`;
  expect(
    rows,
    "effective_memberships has drifted from effective_memberships_source — " +
      "a trigger is missing a case (memberships: drizzle/0084, groups: drizzle/0010).",
  ).toEqual([]);
}

let parent: { id: number };
let child: { id: number };
let standalone: { id: number };
let parentAdmin: { id: number };
let childMember: { id: number };
let outsider: { id: number };
let childPost: number;

beforeAll(async () => {
  parentAdmin = await createUser({ name: "Petra Parent" });
  childMember = await createUser({ name: "Kim Kind" });
  outsider = await createUser({ name: "Ulla Udenfor" });

  parent = await createGroup({ privacyLevel: "public_group" });
  child = await createGroup({ privacyLevel: "private_group", parentId: parent.id });
  standalone = await createGroup({ privacyLevel: "private_group" });

  await createMembership(parentAdmin.id, parent.id, { status: "active", role: "admin" });
  await createMembership(childMember.id, child.id, { status: "active" });

  childPost = await createPost({
    groupId: child.id,
    authorId: childMember.id,
    bodyRaw: "Et opslag i den lukkede undergruppe",
  });
});

describe("the materialisation", () => {
  it("matches its source view after the fixture's writes", async () => {
    await expectNoDrift();
  });

  it("gives a parent group's admin an inherited row on the sub-group", async () => {
    const [row] = await admin<
      {
        is_direct: boolean;
        is_inherited: boolean;
        status: string;
        role: string;
        effective_role: string;
        is_content_visible: boolean;
      }[]
    >`
      SELECT is_direct, is_inherited, status, role, effective_role, is_content_visible
        FROM effective_memberships
       WHERE user_id = ${parentAdmin.id} AND group_id = ${child.id}`;

    expect(row).toMatchObject({
      is_direct: false,
      is_inherited: true,
      // The virtual entry access.ts#currentUserMembership returns.
      status: "active",
      role: "admin",
      effective_role: "admin",
      is_content_visible: true,
    });
  });

  it("inherits ADMIN only — a parent's moderator is nothing in the sub-group", async () => {
    const mod = await createUser();
    await createMembership(mod.id, parent.id, { status: "active", role: "moderator" });

    const rows = await admin`
      SELECT 1 FROM effective_memberships
       WHERE user_id = ${mod.id} AND group_id = ${child.id}`;
    expect(rows).toHaveLength(0);
    await expectNoDrift();
  });

  it("follows a role change, a status change and a deletion immediately", async () => {
    const late = await createUser();
    await createMembership(late.id, standalone.id, { status: "pending" });

    const pending = await admin<{ effective_role: string | null; is_content_visible: boolean }[]>`
      SELECT effective_role, is_content_visible FROM effective_memberships
       WHERE user_id = ${late.id} AND group_id = ${standalone.id}`;
    expect(pending[0]).toMatchObject({ effective_role: null, is_content_visible: false });

    await admin`UPDATE memberships SET status = 'active', role = 'admin'
                 WHERE user_id = ${late.id} AND group_id = ${standalone.id}`;
    const active = await admin<{ effective_role: string | null }[]>`
      SELECT effective_role FROM effective_memberships
       WHERE user_id = ${late.id} AND group_id = ${standalone.id}`;
    expect(active[0]?.effective_role).toBe("admin");

    await admin`DELETE FROM memberships
                 WHERE user_id = ${late.id} AND group_id = ${standalone.id}`;
    const gone = await admin`
      SELECT 1 FROM effective_memberships
       WHERE user_id = ${late.id} AND group_id = ${standalone.id}`;
    expect(gone).toHaveLength(0);
    await expectNoDrift();
  });

  it("follows a group gaining and losing a parent", async () => {
    const orphan = await createGroup({ privacyLevel: "private_group" });

    let rows = await admin`
      SELECT 1 FROM effective_memberships
       WHERE user_id = ${parentAdmin.id} AND group_id = ${orphan.id}`;
    expect(rows).toHaveLength(0);

    await admin`UPDATE groups SET parent_id = ${parent.id} WHERE id = ${orphan.id}`;
    rows = await admin`
      SELECT 1 FROM effective_memberships
       WHERE user_id = ${parentAdmin.id} AND group_id = ${orphan.id} AND is_inherited`;
    expect(rows).toHaveLength(1);
    await expectNoDrift();

    await admin`UPDATE groups SET parent_id = NULL WHERE id = ${orphan.id}`;
    rows = await admin`
      SELECT 1 FROM effective_memberships
       WHERE user_id = ${parentAdmin.id} AND group_id = ${orphan.id}`;
    expect(rows).toHaveLength(0);
    await expectNoDrift();
  });

  it("populates a sub-group created AFTER its parent already had admins", async () => {
    const late = await createGroup({ privacyLevel: "secret_group", parentId: parent.id });
    const rows = await admin`
      SELECT 1 FROM effective_memberships
       WHERE user_id = ${parentAdmin.id} AND group_id = ${late.id} AND is_inherited`;
    expect(rows).toHaveLength(1);
    await expectNoDrift();
  });

  /**
   * OSO-942. A row's `xmin` changes when it is rewritten, so these hold the
   * trigger to the rows a change can actually move: one person's, and only on
   * a column the view reads.
   */
  describe("what a membership change rewrites", () => {
    const version = async (userId: number, groupId: number) =>
      (
        await admin<{ v: string }[]>`
          SELECT xmin::text AS v FROM effective_memberships
           WHERE user_id = ${userId} AND group_id = ${groupId}`
      )[0]?.v;

    it("rewrites nothing for a visit — a column the view does not read", async () => {
      const before = await version(childMember.id, child.id);
      expect(before).toBeDefined();
      await admin`UPDATE memberships SET last_visited_at = now(), is_favourite = true
                   WHERE user_id = ${childMember.id} AND group_id = ${child.id}`;
      expect(await version(childMember.id, child.id)).toBe(before);
    });

    it("rewrites only the changed person's rows, not the rest of the group", async () => {
      const other = await createUser();
      await createMembership(other.id, child.id, { status: "active" });
      const bystander = await version(childMember.id, child.id);
      const inherited = await version(parentAdmin.id, child.id);
      expect(bystander).toBeDefined();
      expect(inherited).toBeDefined();

      await admin`UPDATE memberships SET role = 'moderator'
                   WHERE user_id = ${other.id} AND group_id = ${child.id}`;

      expect(await version(childMember.id, child.id)).toBe(bystander);
      expect(await version(parentAdmin.id, child.id)).toBe(inherited);
      await expectNoDrift();
    });

    it("lets two members of one group change at the same time", async () => {
      // The whole-group resync made the second wait on the first and then
      // fail on the primary key; per person, they never touch the same rows.
      const [a, b] = [await createUser(), await createUser()];
      await createMembership(a.id, standalone.id, { status: "pending" });
      await createMembership(b.id, standalone.id, { status: "pending" });

      let second: Promise<unknown> | undefined;
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        await admin.begin(async (tx) => {
          await tx`UPDATE memberships SET status = 'active'
                    WHERE user_id = ${a.id} AND group_id = ${standalone.id}`;
          // A second connection, while the first transaction is still open.
          second = admin`UPDATE memberships SET status = 'active'
                          WHERE user_id = ${b.id} AND group_id = ${standalone.id}`;
          const blocked = new Promise((_, reject) => {
            timer = setTimeout(() => reject(new Error("blocked on the other member's change")), 5_000);
          });
          await Promise.race([second, blocked]);
        });
      } finally {
        clearTimeout(timer);
        // On a regression the second update is still waiting; let it finish
        // here rather than land in the middle of a later test.
        await second?.catch(() => {});
      }
      await expectNoDrift();
    });
  });

  it("survives a full rebuild without changing a single row", async () => {
    await admin`SELECT app_rebuild_effective_memberships()`;
    await expectNoDrift();
  });
});

describe("the rule the database enforces with it", () => {
  it("lets a PARENT group's admin read a private sub-group's posts (G4 closed)", async () => {
    const rows = await asViewer(parentAdmin.id, (tx) =>
      tx`SELECT id FROM posts WHERE id = ${childPost}`,
    );
    expect(rows).toHaveLength(1);
  });

  it("still hides that sub-group from everybody else", async () => {
    expect(
      await asViewer(outsider.id, (tx) => tx`SELECT id FROM posts WHERE id = ${childPost}`),
    ).toHaveLength(0);
    expect(
      await asViewer(null, (tx) => tx`SELECT id FROM posts WHERE id = ${childPost}`),
    ).toHaveLength(0);
  });

  it("revokes on the very next read — there is no refresh window", async () => {
    const member = await createUser();
    await createMembership(member.id, standalone.id, { status: "active" });
    const post = await createPost({
      groupId: standalone.id,
      authorId: member.id,
      bodyRaw: "Kun for medlemmer",
    });

    expect(
      await asViewer(member.id, (tx) => tx`SELECT id FROM posts WHERE id = ${post}`),
    ).toHaveLength(1);

    await admin`UPDATE memberships SET status = 'expelled'
                 WHERE user_id = ${member.id} AND group_id = ${standalone.id}`;

    expect(
      await asViewer(member.id, (tx) => tx`SELECT id FROM posts WHERE id = ${post}`),
      "an expelled member could still read the group — the materialisation is stale",
    ).toHaveLength(0);
  });

  it("keeps the derived table read-only to the application role", async () => {
    await expect(
      asViewer(
        outsider.id,
        (tx) => tx`INSERT INTO effective_memberships
                     (user_id, group_id, status, is_direct, is_inherited, is_content_visible)
                   VALUES (${outsider.id}, ${standalone.id}, 'active', true, false, true)`,
      ),
    ).rejects.toThrow();
  });
});

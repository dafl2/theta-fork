import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";
import { insertSealedMessages } from "./dm-crypto-helpers.ts";

/**
 * Proves the RLS backstop. This is the regression test for the class of bug
 * PR #107 shipped to production: a read path that forgot to filter returned
 * private and secret group content to an anonymous request.
 *
 * Requires a migrated database. See backend/README.md.
 *   ADMIN_URL=... APP_URL=... pnpm test
 */
const ADMIN_URL =
  process.env.DATABASE_ADMIN_URL ??
  "postgres://theta:theta@127.0.0.1:5432/theta_stage";
const APP_URL =
  process.env.DATABASE_URL ??
  "postgres://theta_app:theta_app@127.0.0.1:5432/theta_stage";

const admin = postgres(ADMIN_URL, { max: 1, prepare: false });
const app = postgres(APP_URL, { max: 1, prepare: false });

/** Runs `fn` in a transaction with the viewer set exactly as a request must. */
async function asViewer<T>(
  viewerId: number | null,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${viewerId == null ? "" : String(viewerId)}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

const ALICE = 9000001; // active member of all three groups
const MALLORY = 9000002; // member of nothing; PENDING on the private group
const PUBLIC_G = 9000010;
const PRIVATE_G = 9000011;
const SECRET_G = 9000012;
const CONVO = 9000400;

beforeAll(async () => {
  await admin.begin(async (tx) => {
    await tx`DELETE FROM groups WHERE id IN (${PUBLIC_G}, ${PRIVATE_G}, ${SECRET_G})`;
    await tx`DELETE FROM conversations WHERE id = ${CONVO}`;
    await tx`DELETE FROM users WHERE id IN (${ALICE}, ${MALLORY})`;

    await tx`INSERT INTO users (id, first_name, last_name, email, active) VALUES
      (${ALICE}, 'Rls', 'Alice', 'rls-alice@example.test', true),
      (${MALLORY}, 'Rls', 'Mallory', 'rls-mallory@example.test', true)`;

    await tx`INSERT INTO groups (id, name, legacy_slug, privacy_level) VALUES
      (${PUBLIC_G}, 'rls public', 'rls-public', 'public_group'),
      (${PRIVATE_G}, 'rls private', 'rls-private', 'private_group'),
      (${SECRET_G}, 'rls secret', 'rls-secret', 'secret_group')`;

    await tx`INSERT INTO memberships (user_id, group_id, role, status) VALUES
      (${ALICE}, ${PUBLIC_G}, 'admin', 'active'),
      (${ALICE}, ${PRIVATE_G}, 'admin', 'active'),
      (${ALICE}, ${SECRET_G}, 'admin', 'active'),
      (${MALLORY}, ${PRIVATE_G}, 'member', 'pending')`;

    await tx`INSERT INTO posts (container_type, container_id, group_id, author_id, body_raw, body_html) VALUES
      ('group', ${PUBLIC_G}, ${PUBLIC_G}, ${ALICE}, 'offentligt', '<p>offentligt</p>'),
      ('group', ${PRIVATE_G}, ${PRIVATE_G}, ${ALICE}, 'privat', '<p>privat</p>'),
      ('group', ${SECRET_G}, ${SECRET_G}, ${ALICE}, 'hemmeligt', '<p>hemmeligt</p>')`;

    await tx`INSERT INTO conversations (id, created_by_id) VALUES (${CONVO}, ${ALICE})`;
    await tx`INSERT INTO conversation_participants (conversation_id, user_id, state)
             VALUES (${CONVO}, ${ALICE}, 'accepted')`;
    await insertSealedMessages(
      CONVO,
      [{ seq: 1, authorId: ALICE, bodyRaw: "hemmelig besked", bodyHtml: "<p>hemmelig besked</p>" }],
      tx as unknown as typeof admin,
    );
  });
});

afterAll(async () => {
  await admin`DELETE FROM groups WHERE id IN (${PUBLIC_G}, ${PRIVATE_G}, ${SECRET_G})`;
  await admin`DELETE FROM conversations WHERE id = ${CONVO}`;
  await admin`DELETE FROM users WHERE id IN (${ALICE}, ${MALLORY})`;
  await admin.end();
  await app.end();
});

const bodies = (tx: postgres.TransactionSql, ids: number[]) =>
  tx<{ body_raw: string }[]>`
    SELECT body_raw FROM posts WHERE group_id IN ${tx(ids)} ORDER BY group_id`;

describe("row-level security", () => {
  it("shows an anonymous viewer public posts and nothing else", async () => {
    const rows = await asViewer(null, (tx) =>
      bodies(tx, [PUBLIC_G, PRIVATE_G, SECRET_G]),
    );
    expect(rows.map((r) => r.body_raw)).toEqual(["offentligt"]);
  });

  /**
   * FLIPPED ON PURPOSE BY OSO-932 (drizzle/0080). The policy hid a secret
   * group's row from a non-member. A Skjult group's page opens for anybody
   * with the link, so the row policy admits every live group — the LISTED
   * rule is the app's (`groupListed`) — and its CONTENT stays hidden: the
   * next test still sees no Skjult post for the same viewer.
   */
  it("admits a Skjult group's row to a non-member, like a private one", async () => {
    const rows = await asViewer(
      MALLORY,
      (tx) =>
        tx<{ slug: string }[]>`SELECT legacy_slug AS slug FROM groups WHERE id IN (${PUBLIC_G}, ${PRIVATE_G}, ${SECRET_G}) ORDER BY legacy_slug`,
    );
    expect(rows.map((r) => r.slug).sort()).toEqual(["rls-private", "rls-public", "rls-secret"].sort());
  });

  it("grants a PENDING applicant nothing at all", async () => {
    const rows = await asViewer(MALLORY, (tx) =>
      bodies(tx, [PUBLIC_G, PRIVATE_G, SECRET_G]),
    );
    expect(rows.map((r) => r.body_raw)).toEqual(["offentligt"]);
  });

  it("shows an active member everything in their groups", async () => {
    const rows = await asViewer(ALICE, (tx) =>
      bodies(tx, [PUBLIC_G, PRIVATE_G, SECRET_G]),
    );
    expect(rows.map((r) => r.body_raw)).toEqual([
      "offentligt",
      "privat",
      "hemmeligt",
    ]);
  });

  it("hides a conversation and its messages from a non-participant", async () => {
    for (const viewer of [null, MALLORY]) {
      const [convos, msgs] = await asViewer(viewer, async (tx) => [
        await tx`SELECT id FROM conversations WHERE id = ${CONVO}`,
        await tx`SELECT id FROM messages WHERE conversation_id = ${CONVO}`,
      ]);
      expect(convos).toHaveLength(0);
      expect(msgs).toHaveLength(0);
    }
  });

  it("shows a participant their conversation", async () => {
    const msgs = await asViewer(
      ALICE,
      (tx) => tx`SELECT id FROM messages WHERE conversation_id = ${CONVO}`,
    );
    expect(msgs).toHaveLength(1);
  });

  it("does not let the viewer survive the transaction", async () => {
    await asViewer(ALICE, async (tx) => tx`SELECT 1`);
    const [row] = await app<{ v: string | null }[]>`
      SELECT nullif(current_setting('app.user_id', true), '') AS v`;
    expect(row?.v ?? null).toBeNull();
  });
});

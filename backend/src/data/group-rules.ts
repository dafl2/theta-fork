import { and, asc, eq, sql } from "drizzle-orm";
import { groupRules } from "../db/schema/index.ts";
import type { CursorPosition } from "../http/cursor.ts";
import type { DataContext } from "./context.ts";

/**
 * GROUP RULES (OSO-648) — the numbered list behind `/groups/{ref}/rules`.
 *
 * POSITIONS ARE DENSE, 1..N PER GROUP, AND THIS FILE OWNS THAT INVARIANT.
 * Every write that can disturb it (`moveGroupRule`, `deleteGroupRule`) ends by
 * renumbering the whole group's list in one statement. The list is capped at
 * 15 by the route, so "rewrite every position" is a handful of rows, and the
 * alternative — shifting a window and reasoning about which neighbours moved —
 * is exactly the kind of arithmetic that leaves a gap behind the first time
 * two writes race. RLS already scopes every statement here to rules the
 * caller may touch; the explicit `(group_id, id)` scoping below is the same
 * belt-and-braces as `deleteBannedWord`'s, and for the same reason: an admin
 * of group A may well be able to SEE group B's rules.
 */

export interface GroupRuleRow {
  id: number;
  groupId: number;
  position: number;
  title: string;
  body: string | null;
  createdAt: Date;
}

export interface GroupRulePage {
  rows: GroupRuleRow[];
  hasMore: boolean;
  last: CursorPosition | null;
}

const ruleColumns = {
  id: groupRules.id,
  groupId: sql<number>`${groupRules.groupId}`.mapWith(Number),
  position: groupRules.position,
  title: groupRules.title,
  body: groupRules.body,
  createdAt: groupRules.createdAt,
};

/**
 * One page, keyset-paged on `(position ASC, id ASC)`. A fifteen-row list
 * still gets a cursor — D4 admits no exception for size (the wordlist's
 * header makes the same argument). `position` is an int, so it rides the
 * cursor as text and comes back through a `::int` cast.
 */
export async function listGroupRulesPage(
  ctx: DataContext,
  groupId: number,
  input: { limit: number; after: CursorPosition | null },
): Promise<GroupRulePage> {
  const where = [eq(groupRules.groupId, groupId)];
  if (input.after) {
    where.push(
      sql`(${groupRules.position}, ${groupRules.id}) > (${input.after.key}::int, ${input.after.id})`,
    );
  }

  const rows = await ctx.tx
    .select(ruleColumns)
    .from(groupRules)
    .where(and(...where))
    .orderBy(asc(groupRules.position), asc(groupRules.id))
    .limit(input.limit + 1);

  const hasMore = rows.length > input.limit;
  const page = hasMore ? rows.slice(0, input.limit) : rows;
  const tail = page.at(-1);

  return {
    rows: page,
    hasMore,
    last: tail ? { unpinned: true, key: String(tail.position), id: tail.id } : null,
  };
}

/**
 * Serialize every order-affecting write to one group's rule list.
 *
 * A transaction-scoped advisory lock rather than a unique `(group_id,
 * position)` index (ruled out in the schema note): it covers the route's
 * read-then-insert cap check too, which no index can. Two-int form —
 * `hashtext` namespaces the lock away from any other advisory user.
 */
export async function lockGroupRulesForWrite(
  ctx: DataContext,
  groupId: number,
): Promise<void> {
  await ctx.tx.execute(
    sql`SELECT pg_advisory_xact_lock(hashtextextended('group_rules:' || ${groupId}::text, 0))`,
  );
}

/** One rule, SCOPED TO THE GROUP — a rule id from another group is a miss. */
export async function findGroupRule(
  ctx: DataContext,
  groupId: number,
  ruleId: number,
): Promise<GroupRuleRow | null> {
  const rows = await ctx.tx
    .select(ruleColumns)
    .from(groupRules)
    .where(and(eq(groupRules.id, ruleId), eq(groupRules.groupId, groupId)))
    .limit(1);
  return rows[0] ?? null;
}

export async function countGroupRules(
  ctx: DataContext,
  groupId: number,
): Promise<number> {
  const rows = await ctx.tx
    .select({ count: sql<number>`count(*)::int` })
    .from(groupRules)
    .where(eq(groupRules.groupId, groupId));
  return rows[0]?.count ?? 0;
}

/**
 * Append at the end of the list. The position is computed in the INSERT
 * itself, so two concurrent appends cannot both read the same max — the
 * second subquery sees the first row (same snapshot rules as any write) or,
 * worst case under concurrent transactions, the renumber on the next
 * move/delete restores density. The 15-cap is the ROUTE's check, against
 * `countGroupRules`, because "the list is full" is a product answer (422),
 * not a storage error.
 */
export async function insertGroupRule(
  ctx: DataContext,
  groupId: number,
  input: { title: string; body: string | null },
): Promise<GroupRuleRow> {
  const rows = await ctx.tx
    .insert(groupRules)
    .values({
      groupId,
      title: input.title,
      body: input.body,
      position: sql`(SELECT COALESCE(MAX(gr.position), 0) + 1 FROM group_rules gr WHERE gr.group_id = ${groupId})`,
    })
    .returning(ruleColumns);
  const row = rows[0];
  if (!row) throw new Error("insertGroupRule returned no row");
  return row;
}

/** Title/body edits. `undefined` = untouched; `body: null` clears it. */
export async function updateGroupRule(
  ctx: DataContext,
  groupId: number,
  ruleId: number,
  patch: { title?: string; body?: string | null },
): Promise<GroupRuleRow | null> {
  if (patch.title === undefined && patch.body === undefined) {
    return findGroupRule(ctx, groupId, ruleId);
  }
  const rows = await ctx.tx
    .update(groupRules)
    .set({
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.body !== undefined ? { body: patch.body } : {}),
    })
    .where(and(eq(groupRules.id, ruleId), eq(groupRules.groupId, groupId)))
    .returning(ruleColumns);
  return rows[0] ?? null;
}

/**
 * Renumber a group's list to a dense 1..N in `(position, id)` order — the one
 * statement every order-disturbing write ends with.
 */
async function renumber(ctx: DataContext, groupId: number): Promise<void> {
  await ctx.tx.execute(sql`
    UPDATE group_rules gr
       SET position = ranked.rn
      FROM (
        SELECT id, row_number() OVER (ORDER BY position, id) AS rn
          FROM group_rules
         WHERE group_id = ${groupId}
      ) ranked
     WHERE gr.id = ranked.id
       AND gr.position <> ranked.rn
  `);
}

/**
 * Move a rule to `newPosition` (clamped to the list) and shift the others.
 * Implemented as "step off the integer grid, then renumber": the moved rule
 * takes `target ± 0.5` expressed as `2*target ∓ 1` on a doubled grid — every
 * position is doubled so the moved rule can land BETWEEN two neighbours, and
 * the closing renumber collapses the grid back to 1..N. No unique constraint
 * is ever transiently violated because there is none (see the schema note).
 */
export async function moveGroupRule(
  ctx: DataContext,
  groupId: number,
  ruleId: number,
  newPosition: number,
): Promise<GroupRuleRow | null> {
  const current = await findGroupRule(ctx, groupId, ruleId);
  if (!current) return null;

  const count = await countGroupRules(ctx, groupId);
  const target = Math.max(1, Math.min(newPosition, count));

  if (target !== current.position) {
    // Doubled grid: rule at position p sits at 2p; the moved rule lands at
    // 2*target-1 (moving up) or 2*target+1 (moving down), i.e. beside the
    // rule currently holding `target`, on the correct side of it.
    const offset = target < current.position ? -1 : 1;
    await ctx.tx
      .update(groupRules)
      .set({ position: sql`${groupRules.position} * 2` })
      .where(eq(groupRules.groupId, groupId));
    await ctx.tx
      .update(groupRules)
      .set({ position: target * 2 + offset })
      .where(and(eq(groupRules.id, ruleId), eq(groupRules.groupId, groupId)));
    await renumber(ctx, groupId);
  }

  return findGroupRule(ctx, groupId, ruleId);
}

/** Delete, then close the gap. `false` = no such rule in this group. */
export async function deleteGroupRule(
  ctx: DataContext,
  groupId: number,
  ruleId: number,
): Promise<boolean> {
  const rows = await ctx.tx
    .delete(groupRules)
    .where(and(eq(groupRules.id, ruleId), eq(groupRules.groupId, groupId)))
    .returning({ id: groupRules.id });
  if (rows.length === 0) return false;
  await renumber(ctx, groupId);
  return true;
}

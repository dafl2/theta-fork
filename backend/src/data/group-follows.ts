import { and, eq, sql } from "drizzle-orm";
import { followableGroup } from "../db/follow-rule.ts";
import { groupFollows } from "../db/schema/index.ts";
import type { DataContext } from "./context.ts";

/**
 * FØLG (OSO-1524, drizzle/0153): the viewer's own follows, and nobody else's.
 * RLS admits only the follower's rows, so nothing here can list or count the
 * followers of a group. Joining ends a follow and a group closing removes
 * them, both by trigger.
 */

/**
 * Follow, IN ONE STATEMENT WITH ITS RULE: the row is written only while the
 * group is public to everyone and the follower is not an active member, so a
 * join or a privacy change committed before the write leaves no follow. One
 * committed while the write is under way can still leave a row; the triggers
 * of drizzle/0153 may not see it, so every read asks `liveFollowSql`, which
 * does not count it. Already following is `followed`, as the PUT is idempotent.
 */
export async function follow(
  ctx: DataContext,
  groupId: number,
  userId: number,
): Promise<"followed" | "member" | "notPublic"> {
  const inserted = (await ctx.tx.execute(sql`
    INSERT INTO group_follows (user_id, group_id)
    SELECT ${userId}, g.id FROM groups g
     WHERE g.id = ${groupId} AND ${followableGroup(sql`g`)}
       AND NOT EXISTS (SELECT 1 FROM memberships m
                        WHERE m.group_id = g.id AND m.user_id = ${userId} AND m.status = 'active')
    ON CONFLICT DO NOTHING
    RETURNING group_id`)) as unknown as unknown[];
  if (inserted.length > 0) return "followed";
  const [why] = (await ctx.tx.execute(sql`
    SELECT EXISTS (SELECT 1 FROM group_follows f WHERE f.group_id = ${groupId} AND f.user_id = ${userId}) AS following,
           EXISTS (SELECT 1 FROM memberships m
                    WHERE m.group_id = ${groupId} AND m.user_id = ${userId} AND m.status = 'active') AS member`)) as unknown as {
    following: boolean;
    member: boolean;
  }[];
  if (why?.following) return "followed";
  return why?.member ? "member" : "notPublic";
}

export async function unfollow(ctx: DataContext, groupId: number, userId: number): Promise<void> {
  await ctx.tx.delete(groupFollows).where(and(eq(groupFollows.groupId, groupId), eq(groupFollows.userId, userId)));
}

/** The follower opened the group: their unread count starts again from now. False when there is no follow. */
export async function markVisited(ctx: DataContext, groupId: number, userId: number): Promise<boolean> {
  const rows = await ctx.tx
    .update(groupFollows)
    .set({ lastVisitedAt: new Date() })
    .where(and(eq(groupFollows.groupId, groupId), eq(groupFollows.userId, userId)))
    .returning({ groupId: groupFollows.groupId });
  return rows.length > 0;
}

import { sql, type SQL } from "drizzle-orm";

/**
 * WHO MAY BE FOLLOWED, AND WHAT COUNTS AS A FOLLOW (OSO-1524), in SQL — the
 * builders the follow write, the group reads and the home feed share
 * (`src/data/group-follows.ts`, `groups.ts`, `content.ts`). Here rather than
 * in a repository, which exports only functions that take the viewer first.
 */

/** Public to everyone: who may be followed, in SQL. `g` names the `groups` row. */
export function followableGroup(g: SQL): SQL {
  return sql`${g}.deleted_at IS NULL AND ${g}.privacy_level = 'public_group'
    AND (${g}.parent_id IS NULL OR ${g}.audience = 'open')`;
}

/**
 * A FOLLOW AS EVERY READ SEES IT: a row, of a group still public to everyone,
 * by somebody who is not an active member of it. A stale row (left by a join
 * or a privacy change that raced the write) is thereby invisible everywhere:
 * `Group.isFollowing`, its unread count, `?member=following`, the feed.
 */
export function liveFollowSql(g: SQL, viewerId: number): SQL {
  return sql`(EXISTS (SELECT 1 FROM group_follows f WHERE f.group_id = ${g}.id AND f.user_id = ${viewerId})
    AND ${followableGroup(g)}
    AND NOT EXISTS (SELECT 1 FROM memberships fm
                     WHERE fm.group_id = ${g}.id AND fm.user_id = ${viewerId} AND fm.status = 'active'))`;
}

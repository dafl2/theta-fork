import { and, desc, eq, gte, sql } from "drizzle-orm";
import { contentReports, groups, ILLEGAL_CONTENT_CATEGORIES } from "../db/schema/index.ts";
import { timestampKey, type CursorPosition } from "../http/cursor.ts";
import type { DataContext } from "./context.ts";

export { ILLEGAL_CONTENT_CATEGORIES };

/**
 * POSTS AND COMMENTS REPORTED TO THETA AS ILLEGAL (OSO-1594, drizzle/0155).
 *
 * RLS keeps every row to its reporter and the site admins, so nothing here
 * can hand one to a group's admins or moderators. The queue reads neither
 * `posts` nor `groups`: a site admin holds no seat in a private group, and the
 * report outlives both (a deleted group takes its posts with it), so what it
 * is about comes off the report row.
 */

export type IllegalContentCategory = (typeof ILLEGAL_CONTENT_CATEGORIES)[number];

export interface ContentReportRow {
  id: number;
  postId: number;
  rootPostId: number;
  kind: "post" | "comment";
  groupId: number;
  groupName: string;
  eventId: number | null;
  /** NULL once the reporter's account is erased. */
  reportedById: number | null;
  category: IllegalContentCategory;
  body: string | null;
  status: "pending" | "handled" | "dismissed";
  createdAt: Date;
}

const columns = {
  id: contentReports.id,
  postId: contentReports.postId,
  rootPostId: contentReports.rootPostId,
  kind: contentReports.kind,
  groupId: contentReports.groupId,
  groupName: contentReports.groupName,
  eventId: contentReports.eventId,
  reportedById: contentReports.reportedById,
  category: contentReports.category,
  body: contentReports.body,
  status: contentReports.status,
  createdAt: contentReports.createdAt,
};

/** Whether this person has already reported this post or comment as illegal. */
export async function reportExists(ctx: DataContext, postId: number, userId: number): Promise<boolean> {
  const rows = await ctx.tx
    .select({ one: sql<number>`1` })
    .from(contentReports)
    .where(and(eq(contentReports.postId, postId), eq(contentReports.reportedById, userId)))
    .limit(1);
  return rows.length > 0;
}

/** How many this person has filed since `since`, for the daily cap. */
export async function countCreatedSince(ctx: DataContext, userId: number, since: Date): Promise<number> {
  const rows = await ctx.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(contentReports)
    .where(and(eq(contentReports.reportedById, userId), gte(contentReports.createdAt, since)));
  return rows[0]?.n ?? 0;
}

/**
 * File one. `null` when the one-per-person index refused it: a second request
 * racing the first, which the route answers as the duplicate it is.
 */
export async function createReport(
  ctx: DataContext,
  input: {
    postId: number;
    rootPostId: number;
    kind: "post" | "comment";
    groupId: number;
    eventId: number | null;
    userId: number;
    /** The content's author; NULL when their account is already gone. */
    reportedUserId: number | null;
    category: IllegalContentCategory;
    body: string | null;
  },
): Promise<ContentReportRow | null> {
  const { userId, ...rest } = input;
  const rows = await ctx.tx
    .insert(contentReports)
    .values({
      ...rest,
      reportedById: userId,
      // Written down now: the report must still say which group once it is gone.
      // OSO-1643: a groupless event's discussion is in no group the reporter
      // can see (the host group is hidden), so it says which event instead.
      groupName: sql<string>`COALESCE(
        (SELECT ${groups.name} FROM ${groups} WHERE ${groups.id} = ${input.groupId}),
        (SELECT crv.title FROM events crv WHERE crv.id = ${input.eventId} AND crv.groupless),
        '')`,
    })
    .onConflictDoNothing()
    .returning(columns);
  return rows[0] ?? null;
}

/**
 * The staff queue, newest first, cursor-paged on `(createdAt DESC, id DESC)`
 * as the other two. NEVER A REPORT ABOUT ITS READER: a site admin's own post
 * may be the one reported, and they would otherwise read who reported it.
 * (`IS DISTINCT FROM`: an erased author is NULL, and that report is listed.)
 */
export async function listReportsPage(
  ctx: DataContext,
  opts: { limit: number; after: CursorPosition | null },
): Promise<{ rows: ContentReportRow[]; hasMore: boolean; last: CursorPosition | null }> {
  const conditions = [sql`${contentReports.reportedUserId} IS DISTINCT FROM ${ctx.viewer.id}`];
  if (opts.after) {
    conditions.push(
      sql`(
        ${contentReports.createdAt} < ${opts.after.key}::timestamptz
        OR (${contentReports.createdAt} = ${opts.after.key}::timestamptz
            AND ${contentReports.id} < ${opts.after.id})
      )`,
    );
  }
  const rows = await ctx.tx
    .select({ ...columns, sortKey: sql<string>`${contentReports.createdAt}::text`.as("sort_key") })
    .from(contentReports)
    .where(and(...conditions))
    .orderBy(desc(contentReports.createdAt), desc(contentReports.id))
    .limit(opts.limit + 1);

  const hasMore = rows.length > opts.limit;
  const page = hasMore ? rows.slice(0, opts.limit) : rows;
  const tail = page[page.length - 1];
  return {
    rows: page.map(({ sortKey: _sortKey, ...rest }) => rest),
    hasMore,
    last: tail === undefined ? null : { unpinned: false, key: timestampKey(tail.sortKey), id: tail.id },
  };
}

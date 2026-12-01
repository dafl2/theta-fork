import { sql, type SQL } from "drizzle-orm";
import type { PgColumn } from "drizzle-orm/pg-core";

/**
 * THE GROUP TREE IN SQL (OSO-1375). Thin wrappers over the definer helpers in
 * drizzle/0135, so a query never re-derives the walk. Ids only: a name on the
 * wire still goes through the LISTED rule.
 */

/** The proper ancestors of `g` (nearest first in the function; a set here). */
export const ancestorIds = (g: SQL | PgColumn): SQL => sql`(SELECT a.group_id FROM app_group_ancestors(${g}) a)`;

/** The proper descendants of `g`, any depth. */
export const descendantIds = (g: SQL | PgColumn): SQL => sql`(SELECT d.group_id FROM app_group_descendants(${g}) d)`;

/** 1 for a top-level group. */
export const groupDepth = (g: SQL | PgColumn): SQL<number> => sql<number>`app_group_depth(${g})`;

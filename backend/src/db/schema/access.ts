import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  foreignKey,
  index,
  pgTable,
  primaryKey,
} from "drizzle-orm/pg-core";
import { groups } from "./groups.ts";
import { membershipRole, membershipStatus } from "./enums.ts";
import { users } from "./users.ts";

/**
 * effective_memberships — ONE answer to "what is this viewer to this group?"
 *
 * A DERIVED table. Nothing in the application writes it: it is loaded from the
 * view `effective_memberships_source` by database triggers on `memberships`
 * and `groups`, in the same transaction as the write that changed the answer.
 * The full reasoning — including why it is a trigger-maintained table rather
 * than a `MATERIALIZED VIEW` (a refresh cadence is a staleness window on an
 * access-control predicate) — is in `drizzle/0010_effective_memberships.sql`.
 *
 * WHY IT EXISTS. `src/modules/groups/access.ts` honours the admin a PARENT
 * group's admins inherit over a sub-group; the RLS policies honoured it for
 * writes and not for reads, so the answer depended on which table the read
 * went through (quirk G4/QR5). Both layers now read this one table:
 *
 *   - the repository, through `src/db/visibility.ts` and
 *     `groupsRepo.loadGroupAccess`;
 *   - the policies, through `app_effective_role` / `app_is_effective_member` /
 *     `app_is_group_admin` / `app_can_see_group_content`.
 *
 * The `memberships` table is still THE table: a row here is a fact ABOUT a
 * membership, not a membership. Write to `memberships`; read from either.
 *
 * NOTE FOR drizzle-kit: the triggers, the source view and this table's RLS
 * policy are hand-written SQL and are not expressible here. Do not "generate"
 * a migration that drops them.
 */
export const effectiveMemberships = pgTable(
  "effective_memberships",
  {
    userId: bigint({ mode: "number" }).notNull(),
    groupId: bigint({ mode: "number" }).notNull(),

    /** The DIRECT membership's status, or `active` for a purely inherited admin. */
    status: membershipStatus().notNull(),
    /** The role on the membership row. NULL when the viewer only inherits. */
    directRole: membershipRole(),

    /** There is a real row in {@link memberships} behind this. */
    isDirect: boolean().notNull(),
    /** The viewer is an active `admin` of this group's PARENT. */
    isInherited: boolean().notNull(),

    /** The role as the API reports it — inheritance elevates to `admin`. */
    role: membershipRole(),
    /** The role for AUTHORISATION. NULL unless active or inherited. */
    effectiveRole: membershipRole(),
    /** May the viewer read this group's content on the strength of THIS row? */
    isContentVisible: boolean().notNull(),
  },
  (t) => [
    primaryKey({
      name: "effective_memberships_pkey",
      columns: [t.userId, t.groupId],
    }),
    // Named, because drizzle/0010 created them with Postgres' default names
    // and not drizzle-kit's. See README, "Migrations are hand-written".
    foreignKey({
      name: "effective_memberships_user_id_fkey",
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "effective_memberships_group_id_fkey",
      columns: [t.groupId],
      foreignColumns: [groups.id],
    }).onDelete("cascade"),
    index("effective_memberships_group_id_idx").on(t.groupId, t.userId),
    index("effective_memberships_visible_idx")
      .on(t.userId, t.groupId)
      .where(sql`${t.isContentVisible}`),
  ],
);

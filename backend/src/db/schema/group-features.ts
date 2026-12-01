import { bigint, boolean, foreignKey, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { timestamps } from "./_shared.ts";
import { groups } from "./groups.ts";

/**
 * Which experiments are switched on for which groups. See
 * `drizzle/0041_group_features.sql` for why this is a table rather than a
 * column, and why reading it is group-content-visible while writing it is
 * staff-only.
 *
 * AN ABSENT ROW MEANS OFF. Nothing writes a row of `false` to mean "not
 * enabled" — that is what having no row already says, for every group that has
 * never been considered. A row with `enabled = false` is a DIFFERENT
 * statement: this group was switched on and then switched off again, which an
 * operator may want to see. Both read as off; only one is a decision.
 *
 * The composite primary key is the identity. There is deliberately no `id`:
 * a surrogate key would permit two rows for one (group, feature) and so
 * permit the same feature both on and off for the same group.
 */
export const groupFeatures = pgTable(
  "group_features",
  {
    groupId: bigint({ mode: "number" }).notNull(),
    /**
     * Free text in the database, a closed union in the application — see
     * `GroupFeature` in `data/group-features.ts`. Adding or retiring an
     * experiment is a code change, never a migration.
     */
    feature: text().notNull(),
    enabled: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    // Named to match what `CREATE TABLE ... PRIMARY KEY (...)` produces in
    // 0041: Postgres calls it `<table>_pkey`, drizzle would default to
    // `<table>_<cols>_pk`, and schema-drift compares constraint NAMES.
    primaryKey({ name: "group_features_pkey", columns: [t.groupId, t.feature] }),
    foreignKey({
      name: "group_features_group_id_fkey",
      columns: [t.groupId],
      foreignColumns: [groups.id],
    }).onDelete("cascade"),
  ],
);

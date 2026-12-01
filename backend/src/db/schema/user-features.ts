import { bigint, boolean, foreignKey, pgTable, primaryKey, text } from "drizzle-orm/pg-core";
import { timestamps } from "./_shared.ts";
import { users } from "./users.ts";

/**
 * Which experiments a site admin has granted to which people — the per-user
 * twin of `groupFeatures`. See `drizzle/0068_user_features.sql` for the RLS
 * (read your own, write staff-only); everything `group-features.ts` says about
 * absent rows and the composite key holds here too.
 */
export const userFeatures = pgTable(
  "user_features",
  {
    userId: bigint({ mode: "number" }).notNull(),
    /** Free text; the closed set is `USER_FEATURES` in `data/user-features.ts`. */
    feature: text().notNull(),
    enabled: boolean().notNull().default(false),
    /**
     * The person's own switch (OSO-1077): on, on every device, once they opt
     * in. Only meaningful while `enabled`, and revoking the grant clears it.
     * They set it through `app_set_experiment_opt_in` (drizzle/0106), never by
     * writing this row, which RLS keeps staff-only.
     */
    optedIn: boolean().notNull().default(false),
    ...timestamps,
  },
  (t) => [
    // Postgres' default names, because hand-written SQL created them.
    primaryKey({ name: "user_features_pkey", columns: [t.userId, t.feature] }),
    foreignKey({
      name: "user_features_user_id_fkey",
      columns: [t.userId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
  ],
);

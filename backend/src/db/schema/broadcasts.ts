import {
  bigint,
  index,
  integer,
  jsonb,
  pgTable,
  text,
} from "drizzle-orm/pg-core";
import { fk, publicPk, timestamps } from "./_shared.ts";
import { broadcastStatus } from "./enums.ts";
import { groups } from "./groups.ts";
import { users } from "./users.ts";

/**
 * A mass-post from a parent group: one authored message fanned out into many
 * sub-groups as separate posts, each with its own comment thread, marked so the
 * UI can badge it "from <parent group>".
 *
 * The old system tracked the fan-out in a second table,
 * `theta_broadcast_topics(broadcast_id, category_id, topic_id)`, AND stamped a
 * `theta_broadcast_id` custom field on every produced topic — the same fact
 * written twice, in two places that could disagree. Here the produced post
 * carries `posts.broadcast_id` and nothing else is stored: the join table was
 * exactly `(broadcast_id, group_id) -> post_id`, which
 * `posts(broadcast_id, group_id)` already answers.
 */
export const broadcasts = pgTable(
  "broadcasts",
  {
    id: publicPk("broadcasts"),
    /** The parent group the message was sent FROM. */
    parentGroupId: bigint({ mode: "number" })
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    authorId: fk().references(() => users.id, { onDelete: "set null" }),
    title: text(),
    bodyRaw: text().notNull(),
    /** Which sub-groups were targeted (location filter, explicit ids, …). */
    filters: jsonb(),
    targetCount: integer().notNull().default(0),
    status: broadcastStatus().notNull().default("pending"),
    ...timestamps,
  },
  (t) => [
    index("broadcasts_parent_group_id_created_at_idx").on(
      t.parentGroupId,
      t.createdAt.desc(),
    ),
    index("broadcasts_status_idx").on(t.status),
  ],
);

import {
  bigint,
  boolean,
  foreignKey,
  pgTable,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { pk, timestamps } from "./_shared.ts";
import { groups } from "./groups.ts";
import { users } from "./users.ts";

/**
 * A group's bot. ONE row per group, ONE row per bot — both directions are
 * unique, because the bot's account itself is `group_bots.bot_user_id`, a
 * real row in `users` with `is_bot = true` (see users.ts), and there is no
 * scenario where two groups share an account or one group has two.
 *
 * The bot's NAME lives on `users.first_name` (it is a `users` row like any
 * other) — nothing here duplicates it. What lives here is what is specific
 * to being a group's configured bot rather than a person: the admin-editable
 * persona text (layered under a fixed platform base prompt at request time,
 * `modules/llm-bot/persona.ts` — never stored merged) and whether it is
 * currently answering at all.
 *
 * `enabled` is a toggle, not a delete: switching a bot off must not lose the
 * persona an admin wrote, and must not orphan the account's post/message
 * history. Deleting the group deletes this row (`ON DELETE CASCADE`) and,
 * separately, the bot's `users` row — cascades that remove a whole group's
 * worth of state together, not a live toggle for pausing it.
 */
export const groupBots = pgTable(
  "group_bots",
  {
    id: pk(),
    groupId: bigint({ mode: "number" }).notNull(),
    botUserId: bigint({ mode: "number" }).notNull(),

    /** Admin-editable. Layered under the fixed base prompt, never merged here. */
    personaText: text().notNull().default(""),
    /** Off ≠ deleted — see the table comment. */
    enabled: boolean().notNull().default(true),

    createdById: bigint({ mode: "number" }),

    ...timestamps,
  },
  // The foreign keys carry Postgres' default names because drizzle/0034
  // wrote them by hand. See README, "Migrations are hand-written".
  (t) => [
    foreignKey({
      name: "group_bots_group_id_fkey",
      columns: [t.groupId],
      foreignColumns: [groups.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "group_bots_bot_user_id_fkey",
      columns: [t.botUserId],
      foreignColumns: [users.id],
    }).onDelete("cascade"),
    foreignKey({
      name: "group_bots_created_by_id_fkey",
      columns: [t.createdById],
      foreignColumns: [users.id],
    }).onDelete("set null"),
    // One bot per group.
    uniqueIndex("group_bots_group_id_key").on(t.groupId),
    // One group per bot account.
    uniqueIndex("group_bots_bot_user_id_key").on(t.botUserId),
  ],
);

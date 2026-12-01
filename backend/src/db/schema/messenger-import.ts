import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { fk, publicPk, timestamps, ts } from "./_shared.ts";
import { conversations, messages } from "./conversations.ts";
import { groups } from "./groups.ts";
import { uploads } from "./uploads.ts";
import { users } from "./users.ts";

/**
 * SEEDING A GROUP'S CHAT FROM A MESSENGER EXPORT — OSO-1016, the
 * `messenger_import` group experiment. See `drizzle/0097_messenger_import.sql`
 * for the RLS (the group's admins and staff, nobody else) and the SQL functions
 * that claim, re-map and undo, and
 * `theta-internal/plans/superpowers/specs/2026-10-12-messenger-import.md` for the decisions.
 *
 *   draft → committing → done → undone
 *                      ↘ failed
 */
export const messengerImports = pgTable(
  "messenger_imports",
  {
    id: publicPk("messenger_imports"),
    groupId: bigint({ mode: "number" })
      .notNull()
      .references(() => groups.id, { onDelete: "cascade" }),
    conversationId: bigint({ mode: "number" })
      .notNull()
      .references(() => conversations.id, { onDelete: "cascade" }),
    createdById: fk().references(() => users.id, { onDelete: "set null" }),
    status: text().notNull().default("draft"),
    source: text().notNull(),
    /** The export's own id for the thread (its folder), so a re-picked zip resumes. */
    threadKey: text().notNull(),
    title: text().notNull(),
    messageCount: integer().notNull().default(0),
    mediaCount: integer().notNull().default(0),
    mediaBytes: bigint({ mode: "number" }).notNull().default(0),
    /** What went wrong in the commit job — for the admin's page, in plain words. */
    error: text(),
    committedAt: ts(),
    undoneAt: ts(),
    /** A draft nobody commits is discarded by the nightly purge after this. */
    expiresAt: ts().notNull().default(sql`now() + interval '7 days'`),
    ...timestamps,
  },
  (t) => [
    check(
      "messenger_imports_status_check",
      sql`${t.status} IN ('draft', 'committing', 'done', 'failed', 'undone')`,
    ),
    check("messenger_imports_source_check", sql`${t.source} IN ('facebook', 'messenger_e2ee')`),
    uniqueIndex("messenger_imports_live_key")
      .on(t.conversationId)
      .where(sql`${t.status} IN ('draft', 'committing', 'done')`),
    index("messenger_imports_group_id_idx").on(t.groupId, t.createdAt),
  ],
);

/** One Facebook display name in one import, and who it is mapped to. */
export const messengerImportAuthors = pgTable(
  "messenger_import_authors",
  {
    id: publicPk("messenger_import_authors"),
    importId: bigint({ mode: "number" })
      .notNull()
      .references(() => messengerImports.id, { onDelete: "cascade" }),
    name: text().notNull(),
    userId: fk().references(() => users.id, { onDelete: "set null" }),
    /** `hashToken(messengerClaimTokenFor(id, claimNonce, claimKid))` while the name has a live link. */
    claimTokenHash: text(),
    /** The key id the token was derived under, so a key rotation does not change a link. */
    claimKid: text(),
    /** Moves each time the name is given a link again; see drizzle/0097. */
    claimNonce: integer().notNull().default(0),
    claimedAt: ts(),
    ...timestamps,
  },
  (t) => [
    uniqueIndex("messenger_import_authors_import_id_name_key").on(t.importId, t.name),
    uniqueIndex("messenger_import_authors_claim_token_hash_key")
      .on(t.claimTokenHash)
      .where(sql`${t.claimTokenHash} IS NOT NULL`),
  ],
);

export interface StagedMedia {
  path: string;
  kind: "image" | "video" | "audio" | "file";
}

export interface StagedReaction {
  actor: string;
  emoji: string;
}

/** A normalised message, staged until commit and kept after it (see 0097). */
export const messengerImportItems = pgTable(
  "messenger_import_items",
  {
    importId: bigint({ mode: "number" })
      .notNull()
      .references(() => messengerImports.id, { onDelete: "cascade" }),
    /** 0-based position in the thread, oldest first. */
    idx: integer().notNull(),
    authorName: text().notNull(),
    sentAt: ts().notNull(),
    body: text(),
    media: jsonb().$type<StagedMedia[]>().notNull().default(sql`'[]'::jsonb`),
    reactions: jsonb().$type<StagedReaction[]>().notNull().default(sql`'[]'::jsonb`),
    messageId: fk().references(() => messages.id, { onDelete: "set null" }),
  },
  (t) => [
    primaryKey({ name: "messenger_import_items_pkey", columns: [t.importId, t.idx] }),
    // DM text, sealed at rest (drizzle/0097); cleared at commit.
    check("messenger_import_items_body_sealed", sql`${t.body} IS NULL OR ${t.body} = '' OR ${t.body} LIKE 'dm1.%'`),
    index("messenger_import_items_message_id_idx")
      .on(t.messageId)
      .where(sql`${t.messageId} IS NOT NULL`),
  ],
);

/** A draft's uploaded file, keyed by its path inside the export. */
export const messengerImportMedia = pgTable(
  "messenger_import_media",
  {
    importId: bigint({ mode: "number" })
      .notNull()
      .references(() => messengerImports.id, { onDelete: "cascade" }),
    path: text().notNull(),
    uploadId: bigint({ mode: "number" })
      .notNull()
      .references(() => uploads.id, { onDelete: "cascade" }),
  },
  (t) => [primaryKey({ name: "messenger_import_media_pkey", columns: [t.importId, t.path] })],
);

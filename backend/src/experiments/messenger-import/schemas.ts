import { z } from "zod";
import { entityId, timestamp } from "../../schemas/common.ts";
import { UserSummarySchema } from "../../schemas/user.ts";
import { containsColon, isBlankEmoji } from "../../modules/reactions/emoji.ts";

/**
 * MESSENGER IMPORT, ON THE WIRE (OSO-1016). The browser reads the export and
 * normalises it (next-app/experiments/messenger-import/lib); what arrives here
 * is that ONE neutral shape, whichever of Meta's two formats it came from.
 */

/** Generous, not tight: a Messenger message has no length limit worth copying. */
const MAX_TEXT = 20_000;
/** One thread, all of it. The largest real one seen had ~10k per file, several files. */
const MAX_MESSAGES = 200_000;
const MAX_NAME = 200;
/** Messenger opened in 2008; Facebook's chat before it, 2004. Nothing older is real. */
const EARLIEST = Date.UTC(2004, 0, 1);

export const MessengerImportAuthorSchema = z
  .object({
    id: entityId("messengerImportAuthor"),
    /** The Facebook display name, as the export spells it. */
    name: z.string(),
    /** Who it is mapped to, or `null`: shown as "<name> · fra Messenger". */
    user: UserSummarySchema.nullable(),
    messageCount: z.number().int().nonnegative(),
    /** When somebody signed up or in through this name's link. */
    claimedAt: timestamp().nullable(),
    /** A claim link exists — ask `POST …/authors/{id}/link` for it. */
    hasClaimLink: z.boolean(),
  })
  .meta({ id: "MessengerImportAuthor" });

export const MessengerImportSchema = z
  .object({
    id: entityId("messengerImport"),
    /** The group's chat it lands in — what its files are uploaded into (scope). */
    conversationId: entityId("conversation"),
    status: z.enum(["draft", "committing", "done", "failed", "undone"]),
    source: z.enum(["facebook", "messenger_e2ee"]),
    threadKey: z.string(),
    title: z.string(),
    messageCount: z.number().int().nonnegative(),
    /** How many of `messageCount` the server has. A draft is complete when they match. */
    receivedCount: z.number().int().nonnegative(),
    /**
     * How many messages a DONE import put in the chat — fewer than
     * `messageCount` when some had nothing left to show. `null` before.
     */
    importedCount: z.number().int().nonnegative().nullable(),
    /** The export paths already uploaded — what a resumed upload skips. Drafts only. */
    uploadedPaths: z.array(z.string()),
    mediaBytes: z.number().int().nonnegative(),
    /** The per-import cap, `MESSENGER_IMPORT_MAX_BYTES`. */
    maxMediaBytes: z.number().int().positive(),
    /** Uploaded videos still being transcoded; a commit waits for them. */
    processingCount: z.number().int().nonnegative(),
    /**
     * The files the staged messages carry, and how many of them are up — so a
     * page that has not got the zips can still tell "files are missing" from
     * "everything is sent and only videos are processing". Drafts only.
     */
    fileCount: z.number().int().nonnegative(),
    uploadedFileCount: z.number().int().nonnegative(),
    /** Why the commit failed, in the admin's words. */
    error: z.string().nullable(),
    authors: z.array(MessengerImportAuthorSchema),
    createdAt: timestamp(),
    committedAt: timestamp().nullable(),
    expiresAt: timestamp(),
    can: z.object({
      commit: z.boolean(),
      /** Throw a draft or a failed commit away. */
      discard: z.boolean(),
      /** Remove the imported messages from the chat. */
      undo: z.boolean(),
    }),
  })
  .meta({ id: "MessengerImport" });

export const CreateMessengerImportBodySchema = z
  .strictObject({
    source: z.enum(["facebook", "messenger_e2ee"]),
    threadKey: z.string().min(1).max(1000),
    title: z.string().trim().min(1).max(500),
    messageCount: z.number().int().positive().max(MAX_MESSAGES),
    /**
     * Every sender and reactor name in the thread, once each, WITH who it is —
     * a member's id or `null` — so a new draft is created already mapped, in
     * one statement, rather than mapped name by name afterwards (a half-mapped
     * draft is what an interrupted mapping used to leave).
     */
    authors: z
      .array(z.strictObject({ name: z.string().min(1).max(MAX_NAME), userId: entityId("user").nullable() }))
      .min(1)
      .max(2000)
      .refine((authors) => new Set(authors.map((a) => a.name)).size === authors.length, {
        message: "each name once",
      }),
  })
  .meta({ id: "CreateMessengerImportBody" });

const ItemSchema = z.strictObject({
  idx: z.number().int().nonnegative(),
  sender: z.string().min(1).max(MAX_NAME),
  /**
   * Milliseconds. BOUNDED because it becomes the message's id (time-ordered,
   * drizzle/0076): a microsecond stamp read as milliseconds would be the year
   * 55,000 and an id past 2^53, and anything in the future would sort after
   * every message written since. A day of slack for clocks.
   */
  sentAt: z
    .number()
    .int()
    .min(EARLIEST)
    .refine((ms) => ms <= Date.now() + 86_400_000, { message: "sentAt is in the future" }),
  text: z.string().max(MAX_TEXT).nullable(),
  media: z
    .array(
      z.strictObject({
        path: z.string().min(1).max(1000),
        kind: z.enum(["image", "video", "audio", "file"]),
      }),
    )
    .max(100),
  reactions: z
    .array(
      z.strictObject({
        actor: z.string().min(1).max(MAX_NAME),
        // The routes' rule (OSO-1242): these rows reach `message_reactions`
        // later, past every route, when a name is claimed (0097).
        emoji: z
          .string()
          .min(1)
          .max(64)
          .refine((e) => !isBlankEmoji(e.trim()) && !containsColon(e), "not an emoji"),
      }),
    )
    .max(500),
});

export const MessengerImportItemsBodySchema = z
  .strictObject({
    items: z
      .array(ItemSchema)
      .min(1)
      .max(2000)
      .refine((items) => new Set(items.map((i) => i.idx)).size === items.length, {
        message: "idx must be unique within a batch",
      }),
  })
  .meta({ id: "MessengerImportItemsBody" });

export const MessengerImportMediaBodySchema = z
  .strictObject({
    /** The file's path inside the export, as the staged message names it. */
    path: z.string().min(1).max(1000),
    /** The `POST /uploads` result, uploaded with scope `{type: "conversation", id: <the chat>}`. */
    uploadId: entityId("upload"),
  })
  .meta({ id: "MessengerImportMediaBody" });

export const MessengerImportAuthorBodySchema = z
  .strictObject({ userId: entityId("user").nullable() })
  .meta({ id: "MessengerImportAuthorBody" });

export const CommitMessengerImportBodySchema = z
  .strictObject({
    /** "Everybody in this chat is OK with it" — spec decision 5. Must be `true`. */
    consent: z.literal(true),
  })
  .meta({ id: "CommitMessengerImportBody" });

export const MessengerClaimSchema = z
  .object({
    groupId: entityId("group"),
    groupName: z.string(),
    /** The Facebook name the link claims. */
    authorName: z.string(),
    messageCount: z.number().int().nonnegative(),
  })
  .meta({ id: "MessengerClaim" });

export const MessengerClaimedSchema = z
  .object({
    groupId: entityId("group"),
    conversationId: entityId("conversation").nullable(),
  })
  .meta({ id: "MessengerClaimed" });

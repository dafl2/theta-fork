import { sql } from "drizzle-orm";
import { bigint, boolean, check, index, pgTable, text, uniqueIndex } from "drizzle-orm/pg-core";
import { fk, nowDefault, publicPk, ts } from "./_shared.ts";
import { users } from "./users.ts";

/**
 * "DOWNLOAD DINE DATA" — OSO-693 (GDPR art. 15/20).
 *
 * One row per export a member has asked for. The job (`theta.data-export`)
 * builds a zip of everything that is theirs, stores it under `storage_key`
 * and mails a link to the settings page; the download itself needs the
 * member's own session (a link in a forwarded mail opens nothing).
 *
 *   pending → ready → expired      (the nightly clean-up, 7 days after ready)
 *   pending → failed               (the job gave up; asking again is allowed)
 *
 * AT MOST ONE PENDING PER MEMBER — the partial unique index is the rule, so
 * two taps, two tabs or two replicas cannot start two builds. A READY export
 * does not block a new one: asking again replaces it once the new one is
 * built.
 *
 * `user_id` IS SET NULL, NOT CASCADE, on account deletion: the row outlives
 * the member just long enough for the clean-up to delete the file it points
 * at. A cascade would leave the bytes in the bucket with nothing to find them.
 *
 * WHAT GOES IN IS THE MEMBER'S CHOICE (OSO-814): images, videos and other
 * files can each be left out. A video comes as the compressed MP4 that is
 * played on the site unless `video_originals` is set, because an original can
 * be many times that size (the first real export weighed 4.4 GB).
 */
export const dataExports = pgTable(
  "data_exports",
  {
    id: publicPk("data_exports"),
    userId: fk().references(() => users.id, { onDelete: "set null" }),
    status: text().notNull().default("pending"),
    /** Where the zip lives in the upload store; NULL until ready, and again once the file is gone. */
    storageKey: text(),
    filesize: bigint({ mode: "number" }),
    /** What went wrong, for us — never shown to the member. */
    error: text(),
    requestedAt: ts().notNull().default(nowDefault),
    completedAt: ts(),
    expiresAt: ts(),
    includeImages: boolean().notNull().default(true),
    includeVideos: boolean().notNull().default(true),
    includeFiles: boolean().notNull().default(true),
    videoOriginals: boolean().notNull().default(false),
  },
  (t) => [
    check("data_exports_status_known", sql`${t.status} IN ('pending', 'ready', 'failed', 'expired')`),
    uniqueIndex("data_exports_one_pending_per_user").on(t.userId).where(sql`${t.status} = 'pending'`),
    index("data_exports_user_id_idx").on(t.userId, t.requestedAt.desc()),
    index("data_exports_expires_at_idx").on(t.expiresAt).where(sql`${t.status} = 'ready'`),
  ],
);

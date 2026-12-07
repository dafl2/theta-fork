import { z } from "zod";
import { ILLEGAL_CONTENT_CATEGORIES } from "../data/content-reports.ts";
import { entityId, timestamp } from "./common.ts";
import { UserSummarySchema } from "./user.ts";

/**
 * "ULOVLIGT INDHOLD" (OSO-1594): a post, a comment or a person's messages
 * reported to Theta's staff as illegal, never to a group's admins. One of six
 * categories; `other` ("Andet ulovligt") needs the reporter's own words.
 */
export const IllegalContentCategorySchema = z
  .enum(ILLEGAL_CONTENT_CATEGORIES)
  .meta({ id: "IllegalContentCategory" });

export const CreateContentReportBodySchema = z
  .strictObject({
    category: IllegalContentCategorySchema,
    /** Required, and not blank, when `category` is `other`. */
    text: z.string().max(1000).nullish(),
  })
  .meta({ id: "CreateContentReport" });

/** The reporter's receipt: that it went, and nothing about how it is handled. */
export const ContentReportReceiptSchema = z
  .object({
    id: entityId("contentReport"),
    status: z.enum(["pending", "handled", "dismissed"]),
    createdAt: timestamp(),
  })
  .meta({ id: "ContentReportReceipt" });

/**
 * A report in Theta's staff queue (`/admin/reports`). Who reported, what kind
 * and their words, and where the content is: NOT the content itself, which a
 * site admin without a seat in the group cannot read, and NOT its author
 * (OSO-1595 brings the view and the verdicts, and their fields with them).
 */
export const AdminContentReportSchema = z
  .object({
    id: entityId("contentReport"),
    kind: z.enum(["post", "comment"]),
    postId: entityId("post"),
    /**
     * The content's own page, as it was addressed when the report was filed.
     * It leads nowhere once the post or its group is deleted; the report stays.
     */
    permalink: z.string(),
    /** The group it was in, by the name it had then: still here when the group is not. */
    group: z.object({ id: entityId("group"), name: z.string() }),
    category: IllegalContentCategorySchema,
    text: z.string().nullable(),
    createdAt: timestamp(),
    /** `null` once the reporter's account is erased. */
    reportedBy: UserSummarySchema.nullable(),
    /** OSO-1595: open, or closed by the staff's verdict. */
    status: z.enum(["pending", "handled", "dismissed"]),
    /** Which removal closed it; `null` while pending and when dismissed. */
    outcome: z.enum(["hidden", "deleted"]).nullable(),
    /** The staff's note with the verdict. */
    note: z.string().nullable(),
    handledAt: timestamp().nullable(),
    /**
     * The content as it is now: `visible`, `hidden` (by the group),
     * `staffHidden` (by Theta, which only the staff undo), `deleted`, or
     * `gone` (its group was deleted with it).
     */
    contentState: z.enum(["visible", "hidden", "staffHidden", "deleted", "gone"]),
    /**
     * What was reported, copied when it was filed: the title and the rendered
     * body, sanitised as every `bodyHtml`. `null` for a report filed before
     * the copy existed of content that was already gone.
     */
    snapshot: z.object({ title: z.string().nullable(), bodyHtml: z.string() }).nullable(),
    /** Who wrote it; `null` once their account is erased. */
    author: UserSummarySchema.nullable(),
  })
  .meta({ id: "AdminContentReport" });

/** The staff's verdict on a report (OSO-1595). The note goes to the author and the group's admins, never to the reporter. */
export const StaffVerdictBodySchema = z
  .strictObject({
    note: z.string().max(1000).nullish(),
  })
  .meta({ id: "StaffContentReportVerdict" });

export type AdminContentReport = z.infer<typeof AdminContentReportSchema>;

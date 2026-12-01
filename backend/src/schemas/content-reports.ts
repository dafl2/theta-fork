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
  })
  .meta({ id: "AdminContentReport" });

export type AdminContentReport = z.infer<typeof AdminContentReportSchema>;

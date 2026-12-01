import { z } from "zod";
import { entityId, timestamp } from "./common.ts";
import { AttachmentSchema } from "./posts.ts";
import { UserSummarySchema } from "./user.ts";

/**
 * The group gallery's row — spec §2.3.
 *
 * ITS OWN FILE, AND THE REASON IS A CYCLE. `schemas/posts.ts` imports
 * `GroupSummary` from `schemas/groups.ts`; putting this extension of
 * `Attachment` into `schemas/groups.ts` would close the loop, and a Zod schema
 * built at module scope from a binding that is still in its temporal dead zone
 * is a `ReferenceError` at BOOT whose message names neither file. One leaf
 * module that imports both, and the cycle does not exist.
 */

/**
 * The gallery row — an `Attachment` plus the post it hangs off.
 * `GET /groups/{ref}/media` returned POSTS with nested images and a hand-built
 * author stanza; `GET /groups/{ref}/attachments` returns the pictures, because
 * a gallery is a grid of pictures. Each row is the FROZEN `Attachment` shape a
 * post card already carries — same `url`, same `renditions`, same serializer
 * (src/modules/content/serialize.ts#serializeAttachment) — EXTENDED with
 * the four facts a gallery tile needs and a post card does not.
 *
 * IT IS AN `.extend()`, NOT A WIDENING OF `Attachment` (D9). `Attachment` is
 * embedded in every post, comment and message in the surface; growing it so
 * one screen can render a caption would put four fields on every one of them.
 * The extension gets its own `.meta({id})`, so the generated client sees a
 * distinct `GroupAttachment` type and the document says which operation pays
 * for the extra fields.
 *
 * `postId` IS THE PERMALINK TARGET AND IT IS THE ROOT POST (quirk G6). An
 * attachment on a comment belongs, as far as a link is concerned, to the
 * thread it is in — `/grupper/:slug/opslag/:postId` is what the medier page
 * builds.
 *
 * `author` is `null` for an anonymous post. Not "Anonym" as a name, not a
 * sentinel string: `null` is checkable and cannot be rendered by accident
 * (O-21 deleted the `"anonym"` username sentinel for exactly this reason).
 */
export const GroupAttachmentSchema = AttachmentSchema.extend({
  /** The ROOT post of the thread this attachment is in — the permalink target. */
  postId: entityId("post"),
  /** The root post's title, when it has one. */
  postTitle: z.string().nullable(),
  createdAt: timestamp(),
  /** `null` for an anonymous post, and for a deleted account. */
  author: UserSummarySchema.nullable(),
}).meta({ id: "GroupAttachment" });

export type GroupAttachment = z.infer<typeof GroupAttachmentSchema>;

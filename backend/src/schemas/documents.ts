import { z } from "zod";
import { entityId, timestamp } from "./common.ts";
import { GroupSummarySchema } from "./groups.ts";
import { UserSummarySchema } from "./user.ts";
import { t } from "../lib/i18n.ts";
import documentMessages from "../messages/documents.ts";

/**
 * Documents, on the wire — spec §2.9 #77/#78/#79.
 *
 * A document is a file published into a group's document tab. It is group
 * CONTENT — a private group's PDF is not readable by a stranger holding the
 * link, which is what `src/data/media.ts` fixed — so the collection carries
 * the content rule and every URL on it is signed for anyone but a public
 * group's readers.
 *
 * IT EMBEDS THE UPLOADER AS A FROZEN SUMMARY, not an id (D9): a document row
 * shows who published it, and a second request per row to find out is the
 * waterfall this whole surface exists to delete. `null` when the uploader's
 * account is gone — the file stays, the attribution does not.
 */

/** D11. Computed by the same predicate `DELETE /documents/{id}` enforces. */
export const DocumentCapabilitiesSchema = z
  .object({
    /**
     * The UPLOADER, or somebody who administers the group.
     *
     * A deliberate divergence from `/theta`: the plugin also allowed a group
     * MODERATOR. §2.9 #79 says "uploader / gadmin", and the narrower rule is
     * the one implemented — a moderator's job is the content people post, and
     * removing somebody else's published file is an administrative act.
     * Platform staff are not included (OSO-517): `canAdminister` is a group
     * role, and a site admin holds none here unless they were given one.
     */
    delete: z.boolean(),
  })
  .meta({ id: "DocumentCapabilities" });

/**
 * The folder ON a document: which one, and what it is called.
 *
 * A REFERENCE, NOT `DocumentFolderSchema` — it deliberately carries no
 * `documentCount`. A row in a list of forty files would otherwise make the
 * server count each file's folder forty times to print a number nothing in
 * the row shows.
 */
export const DocumentFolderRefSchema = z
  .object({
    id: entityId("documentFolder"),
    name: z.string(),
  })
  .meta({ id: "DocumentFolderRef" });

export const DocumentSchema = z
  .object({
    id: entityId("document"),
    /** The display name. Falls back to the file's own name at publish time. */
    title: z.string(),
    /** The upload behind it, for a client that wants the metadata resource. */
    uploadId: entityId("upload"),
    filename: z.string(),
    /** Lowercased, no dot. `null` on a file that never had one. */
    extension: z.string().nullable(),
    filesize: z.number().int().nonnegative(),
    /**
     * The media URL — signed for a private group, plain and immutable for a
     * public one (§1.11). For a link that outlives the signature window, use
     * `GET /uploads/{uploadId}/content`.
     */
    url: z.string(),
    /** `null` when the account that published it has been deleted. */
    uploadedBy: UserSummarySchema.nullable(),
    /**
     * ONE LEVEL, NEVER A PATH — OSO-587. The folder a file sits in, or `null`
     * for the ones that sit loose in the tab. There is no separator and no
     * parent: a group's document tab is a shelf with dividers, not a tree.
     *
     * THE ID AND THE NAME, since OSO-716 — it was the bare name, because the
     * name was all a folder was. A client that wants to move the file beside
     * this one needs the id, and a client that wants to print where it lives
     * needs the name; sending one and making the caller look up the other put
     * the fold ("Kurser" is "kurser") back in the client.
     *
     * A FOLDER IS NOT AN ACCESS BOUNDARY. The group's rules and `can.delete`
     * decide who sees and removes a file exactly as they did when the tab was
     * flat; moving a file between folders changes who can find it, never who
     * may read it.
     */
    folder: DocumentFolderRefSchema.nullable(),
    createdAt: timestamp(),
    can: DocumentCapabilitiesSchema,
  })
  .meta({ id: "Document" });

export type Document = z.infer<typeof DocumentSchema>;

/**
 * `GET /documents/{id}` — ONE document, at an address that never expires.
 *
 * THIS IS THE SHAREABLE ADDRESS (OSO-612), and it exists because the two
 * things that looked like it already were not:
 *
 *   `url` on the row is a SIGNED media URL carrying an `exp`. Copied into a
 *   post or an email it stops working at the deadline, and lengthening the
 *   window is the wrong fix — a link that CARRIES its access works for
 *   anybody it is forwarded to, including out of the group.
 *
 *   `GET /uploads/{id}/content` is already a permanent, viewer-checked
 *   redirect (D16) — but it is keyed on the UPLOAD, and since OSO-610 the
 *   upload behind a document CHANGES when somebody replaces the file. An
 *   address that dies on the next corrected version is not permanent either.
 *
 * So the stable name is the DOCUMENT'S id, and this resource carries no access
 * of its own: it looks up who is asking and answers accordingly — the document
 * for anybody who may read the group's content, and `404` for everybody else,
 * byte-identical to a document that does not exist. NOT 403: a 403 would tell
 * a stranger that a secret group holds a file with this id, which is the
 * existence D7 protects and the same answer the list already gives.
 *
 * IT EMBEDS THE GROUP, and the list deliberately does not. A row in a group's
 * own tab is already inside the answer to "which group"; a link somebody was
 * sent is not, and the page it opens has to be able to say where the file
 * lives. `GroupSummary` is the frozen three-field shape every other embedded
 * group uses (D9), not a fourth structurally-identical one.
 */
export const DocumentDetailSchema = DocumentSchema.extend({
  /** Where the file lives. Which folder is still on `folder`, as on any row. */
  group: GroupSummarySchema,
}).meta({ id: "DocumentDetail" });

export type DocumentDetail = z.infer<typeof DocumentDetailSchema>;

/**
 * A folder name on the way IN.
 *
 * 60 characters, because a folder name is a divider label rather than a title
 * — `documents.title` gets 200 for the same reason it needs them.
 *
 * `.trim()` is the whole of the normalisation done here. The case question —
 * "Kurser" and "kurser" being two folders — is answered by the database since
 * OSO-716: `document_folders_group_id_name_key` is unique on
 * `lower(btrim(name))`, so the fold is a constraint rather than something each
 * write has to remember to apply.
 */
const folderName = () => z.string().trim().min(1).max(60);

/**
 * `GET /groups/{ref}/documents/folders` — one row per folder in the group.
 *
 * AN EMPTY FOLDER IS A FOLDER, since OSO-716. It used to be impossible: a
 * folder was the string on `documents.folder`, so it existed exactly as long
 * as something was in it, which is why users met it as "I can't create a
 * folder", "I can't delete one" and "it deleted itself when I moved the last
 * file out". `document_folders` is that row, and `documentCount` can now
 * honestly be `0`.
 */
export const DocumentFolderSchema = z
  .object({
    id: entityId("documentFolder"),
    /**
     * UNCONSTRAINED ON THE WAY OUT, and that is not an oversight.
     *
     * `folderName()` caps a folder somebody CREATES at 60 characters, but
     * `documents.folder` is a plain `text` column the plugin wrote to for two
     * years with nothing validating it, so this list reports what is in the
     * table rather than what today's rules would have allowed. Refusing to
     * serialise an over-long legacy name would turn a 500 into the answer for
     * a group that has one. The read filter (`?folder=`) is widened to match,
     * so every card this returns is a card that opens.
     *
     * It is `btrim`-ed on the way in, which is the one normalisation applied.
     */
    name: z.string(),
    /**
     * Files in it that THIS viewer can see, which is all of them (§1.5) —
     * and `0` for a folder somebody has just made.
     */
    documentCount: z.number().int().nonnegative(),
  })
  .meta({ id: "DocumentFolder" });

/**
 * `PATCH /groups/{ref}/documents/folders/{name}` — rename a folder.
 *
 * ONE FIELD, AND IT IS THE ONLY THING A FOLDER HAS. A folder is the string on
 * `documents.folder` and nothing else — no order, no description, no id — so
 * the whole of "edit a folder" is its name (OSO-689). The rename is an
 * `UPDATE` over the rows carrying the old one, which is what
 * `DocumentFolderSchema` above has always said a rename would be.
 *
 * THE NEW NAME IS A `folderName()`, the same 60-character cap a folder made
 * from the move dialog gets, even though the name being REPLACED may be a
 * 200-character legacy one the plugin wrote. Reading is wider than writing
 * here on purpose (see `ListQuery.folder`): every folder that exists has to be
 * renameable, and none of them has to stay over-long afterwards.
 *
 * RENAMING ONTO A NAME THE GROUP ALREADY HAS MERGES THE TWO, and that is
 * decided rather than overlooked. A folder has no identity apart from its
 * name, so "Refarater" renamed to "Referater" cannot be anything other than
 * the files joining the folder already called that — the alternative is a
 * `409` that leaves somebody's typo uncorrectable without emptying the folder
 * by hand. The response carries the resulting folder, count and all, so a
 * caller can show what it became; the screen warns before asking.
 */
export const RenameFolderBodySchema = z
  .strictObject({ name: folderName() })
  .meta({ id: "RenameFolderBody" });

/**
 * `POST /groups/{ref}/documents`.
 *
 * `z.strictObject`: an unknown field is REFUSED, not dropped (§1.4) — which is
 * why `folder` had to be added here EXPLICITLY to become sendable, and why the
 * field could sit dead in the schema for a year without any caller quietly
 * writing to it. `description` is still not accepted: nothing reads it.
 *
 * `title` IS OPTIONAL AND FALLS BACK TO THE FILENAME, which is what the plugin
 * did and what the screen expects — a member who picks a file and presses
 * publish has not named anything. 200 characters because that is the column's
 * practical limit and the plugin's own slice.
 */
export const CreateDocumentBodySchema = z
  .strictObject({
    uploadId: entityId("upload"),
    title: z.string().trim().min(1).max(200).optional(),
    /**
     * Omitted or `null` publishes the file loose in the tab. An id, and the
     * folder has to EXIST — publishing used to create one by naming it, which
     * is how a group grew three spellings of "Kurser". `422` against this
     * field for a folder that is not this group's (OSO-716).
     */
    folderId: entityId("documentFolder").nullish(),
  })
  .meta({ id: "CreateDocumentBody" });

/**
 * `PATCH /documents/{id}` — move a file between folders, or rename it.
 *
 * TWO OPTIONAL FIELDS AND A FLOOR OF ONE. The move arrived first and its
 * single field was REQUIRED, on the stated grounds that "a body whose only
 * field were optional would make `{}` a legal no-op request". That reasoning
 * survives the rename; the field count does not. A rename must not have to
 * restate the folder the file is already in — a client that has to send a
 * value to leave it alone is a client that will send the wrong one — so both
 * are optional and the EMPTY BODY is what gets refused, by the check below
 * rather than by the shape.
 *
 * `title` was "deliberately not editable here — nobody has asked" (OSO-587).
 * OSO-611 is somebody asking: `scan_0012.pdf` should be able to become
 * "Referat, generalforsamling 2026" without deleting the file and uploading
 * it again. Same cap as `CreateDocumentBodySchema` and the same trim, because
 * it writes the same column.
 *
 * `description` IS STILL NOT ACCEPTED. The column exists and nothing reads it,
 * and OSO-611 explicitly left taking it along as optional: for a document,
 * "Referat, generalforsamling 2026" belongs in the NAME, and a second field
 * turns a rename dialog into a form somebody has to maintain. It stays dead.
 *
 * `uploadId` REPLACES THE FILE IN PLACE — OSO-610. The document keeps its id,
 * its title and its folder, and only the bytes behind it change, so a link
 * that was shared still resolves and the row does not move on the shelf.
 * Same two requirements as `CreateDocumentBodySchema`: the upload must be the
 * caller's own AND scoped to this group's document tab (§1.11).
 *
 * NO VERSION HISTORY, decided rather than deferred. The old upload is simply
 * no longer referenced — which is the exact state `DELETE /documents/{id}`
 * leaves an upload in, and the reaper's contract is FK-based ("orphaned" means
 * "no FK points at it", `src/db/schema/uploads.ts`). Keeping old versions is a
 * bigger feature with its own questions — who may read them, for how long, at
 * whose storage cost — and nobody has asked.
 *
 * `folderId: null` takes the file OUT of its folder and back into the loose
 * list. `title` has no such null: a document always has a display name, and
 * "back to the filename" is a rename to the filename. Neither has `uploadId`:
 * a document without a file is not a document.
 */
export const UpdateDocumentBodySchema = z
  .strictObject({
    folderId: entityId("documentFolder").nullish(),
    title: z.string().trim().min(1).max(200).optional(),
    uploadId: entityId("upload").optional(),
  })
  /**
   * THE FLOOR, and it is checked on the PARSED object on purpose: `{}` and
   * `{"folderId": null}` are different requests — the second unfiles the
   * document — so "did they send anything" cannot be answered by looking for
   * truthy values. `folderId` is `nullish` rather than `nullable` precisely so
   * that absent and null stay distinguishable here.
   */
  .refine((body) => Object.keys(body).length > 0, {
    error: () => t(documentMessages).nothingToChange,
  })
  .meta({ id: "UpdateDocumentBody" });

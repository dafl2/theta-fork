import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DataContext } from "../../data/context.ts";
import { documentsRepo, groupsRepo } from "../../data/index.ts";
import {
  cursorFingerprint,
  decodeCursor,
  limitOf,
  pageInfo,
  paginationFields,
} from "../../http/cursor.ts";
import {
  AUTHENTICATED,
  VIEWER_SCOPED,
  defineRoute,
  groupExists,
  groupVisible,
} from "../../http/define-route.ts";
import { ok, okPage } from "../../http/envelope.ts";
import { requireGroupScope } from "../../http/group-scope.ts";
import { Problem } from "../../http/problems.ts";
import { documentCapabilities } from "../../modules/documents/capabilities.ts";
import { canModerate, canUploadDocument } from "../../modules/groups/access.ts";
import { serializeDocument } from "../../modules/documents/serialize.ts";
import { groupSummary } from "../../modules/groups/serialize.ts";
import { publicTierSet } from "../../modules/media/tier.ts";
import { scopeAdmits } from "../../modules/uploads/scope.ts";
import {
  CreateDocumentBodySchema,
  DocumentDetailSchema,
  DocumentFolderSchema,
  DocumentSchema,
  RenameFolderBodySchema,
  UpdateDocumentBodySchema,
} from "../../schemas/documents.ts";
import { t } from "../../lib/i18n.ts";
import documentMessages from "../../messages/documents.ts";
import sharedMessages from "../../messages/shared.ts";
import { requireParticipation } from "../../modules/groups/suspension.ts";

/**
 * GROUP DOCUMENTS — spec §2.9 #77 / #78 / #79
 *
 * A group's shared drive, and the shape of each operation is decided by the
 * same two rules the rest of the surface runs on.
 *
 *   GET    /groups/{ref}/documents   CONTENT rule. A private group's file list
 *                                    is a 404 for a stranger, byte-identical
 *                                    to a group that does not exist.
 *   GET    …/documents/folders       the same rule, on the AGGREGATE.
 *   PATCH  …/documents/folders/{name} rename it — an UPDATE over the files
 *                                    that carry the name. Group admins only.
 *   DELETE …/documents/folders/{name} empty it back into the loose list. The
 *                                    FILES ARE NOT DELETED. Admins only.
 *   GET    /documents/{id}           the PERMANENT ADDRESS of one file
 *                                    (OSO-612). Viewer-scoped, group from the
 *                                    row, 404 — never 403 — for anyone else.
 *   POST   /groups/{ref}/documents   a WRITE, so the refusal is a 403 and the
 *                                    guard is the weaker EXISTENCE rule —
 *                                    exactly the split `POST /groups/{ref}/posts`
 *                                    makes, for exactly the same reason.
 *   PATCH  /documents/{id}           move it, rename it, or replace its file.
 *   DELETE /documents/{id}           NOT group-prefixed (§2.9 #79). The group
 *                                    comes from the row, like `DELETE /posts/{id}`.
 *
 * What left with the old endpoint. Offset paging and `meta.total` (D4 — a.
 * count that is product-visible is a domain field, and this one never was);
 * `search` became `q` (§1.4); `description`, which the plugin accepted and
 * wrote to a column nothing has ever read.
 *
 * FOLDERS CAME BACK — OSO-587 — AND THEN BECAME REAL, OSO-716.
 *
 * The first version reused what the plugin had left behind: `documents.folder`
 * and `documents_group_id_folder_idx` were never dropped, only left out of the
 * wire because nobody read them, and a group's tab was one flat date-sorted
 * list — the stated reason an association kept its files on Google Drive. It
 * shipped with a note saying a `document_folders` table was "what to build if
 * somebody ever asks for the rest".
 *
 * Somebody asked, in three complaints that were one fact: a folder could not
 * be created, could not be deleted, and deleted ITSELF when the last file left
 * it. All three followed from a folder being a string on the files in it.
 * There is a table now. A folder has an id, can be empty, and is deleted on
 * purpose — with the files in it, which is what the word means.
 *
 * STILL ONE LEVEL, not a tree. No `parent_id`, no path, no separator.
 *
 * NOT POLLABLE. §1.10 fixes the pollable reads at nine and this is not one of
 * them. A document tab does not change while somebody is looking at it.
 */

const RefParams = z.object({
  ref: z.string().min(1).meta({ description: "Group id or slug" }),
});

const DocumentIdParams = z.object({
  id: z.coerce.number().int().positive(),
});

/**
 * A group, and one of its folders BY ID.
 *
 * It was by NAME, because until OSO-716 the name was the only thing a folder
 * had — which also made the address mutable: the URL that renamed a folder
 * stopped being its URL the moment it succeeded. An id survives the rename and
 * cannot be ambiguous about case, and the fold that made "Kurser" and "kurser"
 * one folder now lives in a unique index instead of in every route that
 * addressed one.
 */
const FolderParams = z.object({
  ref: z.string().min(1).meta({ description: "Group id or slug" }),
  id: z.coerce.number().int().positive(),
});

const ListQuery = z.strictObject({
  /**
   * A substring of the TITLE, case-insensitively. `q`, not `search` (§1.4).
   * It is in the cursor fingerprint, so a cursor from one query cannot page
   * another and silently return rows that do not match it.
   */
  q: z.string().trim().min(1).max(200).optional(),
  /**
   * THREE STATES, ONE PARAMETER (OSO-587, by id since OSO-716):
   *
   *   omitted         every file in the group, wherever it is filed. What a
   *                   SEARCH runs under — a member hunting for a file should
   *                   find it without knowing which folder it went into.
   *   `?folderId=`    the LOOSE files, the ones in no folder. The empty string
   *                   is the sentinel and it is spelled out here because it is
   *                   the one thing about this parameter a reader cannot guess.
   *   `?folderId=12`  that folder.
   *
   * The alternative — a second `unfiled=true` boolean — buys a self-describing
   * name and costs a combination (`?folderId=12&unfiled=true`) that has no
   * meaning and would have to be refused.
   *
   * A STRING, COERCED BELOW, because the empty sentinel is not a number and a
   * numeric schema would refuse it before `folderFilter` ever saw it.
   */
  folderId: z
    .string()
    .trim()
    .regex(/^\d*$/, { error: () => t(documentMessages).folderIdFormat })
    /**
     * THE VALUE HAS TO BE AN ID, NOT JUST DIGITS.
     *
     * `Number("99999999999999999999")` is `1e20`, which drizzle hands to
     * Postgres for a `bigint` comparison and Postgres refuses — a 500 out of
     * the one parameter on this route a stranger controls, where every
     * neighbouring refusal is a 422. The write paths never had it: their
     * `z.coerce.number().int().positive()` rejects the value before the query.
     *
     * `isSafeInteger` rather than a digit cap, because a cap that fits int8 is
     * nineteen digits and nineteen digits still overflow it
     * (`9999999999999999999` > `9223372036854775807`). Length is not the
     * property that matters.
     */
    .refine(
      (raw) => raw === "" || (Number.isSafeInteger(Number(raw)) && Number(raw) > 0),
      { error: () => t(documentMessages).folderIdFormat },
    )
    .optional(),
  ...paginationFields,
});

/** `undefined` / `null` / an id, from the one query parameter. */
function folderFilter(raw: string | undefined): number | null | undefined {
  if (raw === undefined) return undefined;
  return raw === "" ? null : Number(raw);
}

/**
 * THE FOLDER A WRITE NAMES — for the publish and for the move.
 *
 * One function for both, for the reason `requireOwnScopedUpload` below is one
 * function: a folder accepted by one write and refused by the other is how a
 * file ends up somewhere the tab cannot show it.
 *
 * IT REFUSES ANOTHER GROUP'S FOLDER, which is the whole point of checking at
 * all. `findFolder` is scoped to the group, so a `folderId` belonging to a
 * group the caller happens to administer elsewhere is simply not found — and
 * the answer is `422` against the field rather than `404`, because the
 * DOCUMENT and the GROUP in the request are both perfectly real. Same shape as
 * `attachmentNotOwned`.
 *
 * `null` in, `null` out: that is "the loose list", not a folder to look up.
 */
async function resolveFolder(
  ctx: DataContext,
  groupId: number,
  folderId: number | null | undefined,
): Promise<number | null> {
  if (folderId == null) return null;
  const folder = await documentsRepo.findFolder(ctx, groupId, folderId);
  if (!folder) {
    throw new Problem("validationFailed", {
      message: t(documentMessages).folderNotInGroup,
      fields: [
        { path: "folderId", code: "validationFailed", message: t(documentMessages).unknownFolder },
      ],
    });
  }
  return folder.id;
}

/**
 * THE FILE BEHIND A DOCUMENT, CHECKED ONCE — for the publish and for the
 * replace (OSO-610).
 *
 * Two requirements, and they refuse with different sentences on purpose:
 *
 *   OWNED   the upload must belong to the caller. "No such file" and "not
 *           yours" are ONE answer — the same sentence `POST /groups/{ref}/posts`
 *           uses — because telling them apart is an enumeration oracle over
 *           every upload id on the site.
 *   SCOPED  §1.11: scope-COMPATIBLE, not merely owned. An upload minted for
 *           group A's document tab cannot be published into group B, which is
 *           the whole point of declaring a scope at write time. "Wrong scope"
 *           is a fact about the CALLER'S OWN file, so they may be told
 *           precisely. `legacy` rows pass (`scopeAdmits`): every migrated
 *           upload predates the vocabulary.
 *
 * Extracted rather than copied into the PATCH: a replace that checked ownership
 * but not scope would let a file minted for one group be swapped into another,
 * which is exactly the hole the publish path closes.
 */
async function requireOwnScopedUpload(
  ctx: DataContext,
  uploadId: number,
  groupId: number,
): Promise<{ id: number; originalFilename: string }> {
  const upload = await documentsRepo.findOwnUpload(ctx, uploadId);
  if (!upload) {
    throw new Problem("attachmentNotOwned", {
      fields: [
        {
          path: "uploadId",
          code: "notOwned",
          message: t(sharedMessages).fileNotFoundOrNotOwned,
        },
      ],
    });
  }
  if (!scopeAdmits(upload, { scope: "document", target: groupId })) {
    throw new Problem("attachmentNotOwned", {
      fields: [
        {
          path: "uploadId",
          code: "notOwned",
          message: t(documentMessages).uploadedElsewhere,
        },
      ],
    });
  }
  return upload;
}

export async function documentRoutes(app: FastifyInstance): Promise<void> {
  /* the list */

  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/documents",
    /**
     * THE CONTENT RULE, and §2.9's auth column ("member, content rule") is
     * ambiguous on purpose-looking grounds that do not survive contact with
     * the data: `test/api-v1-documents.test.ts` pins a SIGNED-OUT visitor
     * reading a PUBLIC group's documents today, and `groupVisible` is what
     * both the RLS policy and `documentsRepo`'s own predicate already
     * implement. Reading "member" literally would log every anonymous reader
     * out of a public group's file tab for no stated reason.
     */
    visibility: groupVisible,
    summary: "Gruppens filer, nyeste først.",
    description:
      "Cursor-paginated (§1.3). `?q=` matches the title. `?folder=Navn` is " +
      "one folder (case-insensitively), `?folder=` with an EMPTY value is the " +
      "files in no folder at all, and omitting it lists every file wherever " +
      "it is filed — which is what a search wants. Each row carries " +
      "`can.delete`, computed by the same predicate DELETE enforces (D11). " +
      "For a private group this is a 404 for a non-member, byte-identical to " +
      "a group that does not exist.",
    schema: { params: RefParams, querystring: ListQuery },
    response: { collection: DocumentSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      const limit = limitOf(request.query);
      const q = request.query.q;
      const folderId = folderFilter(request.query.folderId);

      /**
       * THE FOLDER IS IN THE FINGERPRINT, like every other filter (§1.3), and
       * it takes TWO PARTS to say so safely.
       *
       * THE MODE IS ITS OWN PART, from a closed set, because the three states
       * have to be distinguishable. When this filtered by NAME the danger was
       * concrete — "no filter" was once spelled `"*"`, a group may have a
       * folder called `*`, and a cursor minted for `?folder=*` was then
       * accepted by an unfiltered request and paged rows from every other
       * folder, which is exactly the cross-filter reuse §1.3 forbids. An id
       * cannot collide with a sentinel, but the two parts stay: the mode is
       * what the reader checks, and one fewer moving part here is not worth
       * re-deriving that argument the next time the filter changes shape.
       */
      const fingerprint = cursorFingerprint(
        "documents",
        access.groupId,
        q ?? "",
        folderId === undefined ? "all" : folderId === null ? "unfiled" : "named",
        folderId == null ? "" : String(folderId),
      );
      const after = request.query.cursor
        ? decodeCursor(request.query.cursor, fingerprint)
        : null;

      const result = await request.data(async (ctx) => {
        const page = await documentsRepo.listDocumentsPage(ctx, access.groupId, {
          limit,
          after,
          search: q,
          folderId,
        });
        /**
         * ONE tier query for the whole page, not one per row. The tier is a
         * QUERY (`uploads.secure` was dropped, ruling 11), so a twenty-row
         * list resolved per row is twenty statements — the exact N+1 that
         * `modules/content/assemble.ts` exists to avoid everywhere else.
         */
        const publicUploads = await publicTierSet(
          ctx,
          page.rows.map((row) => row.uploadId),
        );
        return {
          page,
          documents: page.rows.map((row) =>
            serializeDocument(row, {
              access,
              viewerId: request.viewer.id,
              publicUploads,
            }),
          ),
        };
      });

      return okPage(
        result.documents,
        pageInfo({
          limit,
          hasMore: result.page.hasMore,
          fingerprint,
          last: result.page.last,
        }),
      );
    },
  });

  /* the folders */

  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/documents/folders",
    /** The same CONTENT rule as the list it aggregates. */
    visibility: groupVisible,
    summary: "Gruppens dokumentmapper og hvor meget der ligger i dem.",
    description:
      "THE AGGREGATE BEHIND THE TAB, and it cannot be derived client-side: " +
      "the document list is cursor-paged, so a folder whose only file is the " +
      "four hundredth newest is invisible to a client that groups whatever " +
      "page it happens to hold. Same relationship `GET /group-locations` has " +
      "to `GET /groups`, and it runs the SAME content rule, so a count here " +
      "and the list behind `?folderId=` cannot disagree. ONE LEVEL, and since " +
      "OSO-716 a folder is a ROW: it can be empty, `documentCount` is then " +
      "`0`, and it stays on the shelf until somebody deletes it. Ordered by " +
      "name, case-insensitively, and capped rather than paged: a tab with " +
      "one level of folders does not reach the cap.",
    schema: { params: RefParams },
    response: { data: z.array(DocumentFolderSchema) },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      return ok(
        await request.data((ctx) =>
          documentsRepo.listDocumentFolders(ctx, access.groupId),
        ),
      );
    },
  });

  /**
   * THE TWO WRITES ON A FOLDER, which are writes on the FILES IN IT.
   *
   * A folder is the string on `documents.folder` and has no row of its own
   * (OSO-587), so neither of these creates or destroys anything: the rename is
   * an `UPDATE` over the files that carry the name (OSO-689) and the delete
   * sets it to `NULL` and puts them back in the loose list (OSO-690). Nothing
   * a member uploaded is removed by either.
   *
   * `canModerate`, NOT `can.delete`. The per-document predicate is uploader OR
   * moderator, and the uploader arm is right for a FILE, because the uploader
   * is answering for their own. A folder holds other people's: a member who
   * put one file in "Referater" must not be able to rename, or delete, a shelf
   * of twenty they had nothing to do with. The group's `can.moderate` is this
   * same predicate, already on the group document the screen loads, so the ⋮
   * that draws these is drawn from the same boolean the route asks (D11) — no
   * `can` block was added to `DocumentFolder` to say a second time what the
   * group already says.
   *
   * IT WAS ADMINS ONLY until OSO-717. Keeping the shelf tidy is moderation
   * work, and making it an admin's alone is what sent people to the admins to
   * get a typo in a folder name fixed.
   *
   * THE PERMISSION IS CHECKED BEFORE THE FOLDER IS LOOKED UP, so the 403 and
   * the 404 cannot be read as an oracle: a non-admin gets the same refusal for
   * a folder that exists and one that does not.
   *
   * The NAME comes in as a path segment and is matched the way `?folder=` is —
   * case-insensitively, trimmed, across the spellings `FOLDER_KEY` folds into
   * one card. `%2F` survives as one segment, which matters: `documents.folder`
   * is unconstrained text the plugin wrote for two years, and a folder called
   * "Referater/2026" has to be reachable by the only routes that can fix it.
   */

  defineRoute(app, {
    method: "POST",
    url: "/groups/:ref/documents/folders",
    /** A WRITE, so the EXISTENCE rule and a 403 — as `POST …/documents`. */
    visibility: groupExists,
    status: 201,
    summary: "Opret en tom mappe i gruppens dokumenter.",
    description:
      "GROUP ADMINS ONLY, as the rename and the delete: a folder holds other " +
      "members' files. THE FOLDER IS CREATED EMPTY, which is the verb the " +
      "old model could not express at all — a folder used to be the string on " +
      "`documents.folder` and so existed only while a file carried its name. " +
      "A name differing only in case or surrounding space from one the group " +
      "already has is a `409 conflict` naming the folder that took it; the " +
      "fold is a unique index, not a convention, so two admins racing cannot " +
      "produce two 'Referater'.",
    schema: { params: RefParams, body: RenameFolderBodySchema },
    response: { data: DocumentFolderSchema },
    handler: async (request, reply) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");

      const { access } = requireGroupScope(request);
      if (!canModerate(access)) {
        throw new Problem("forbidden", {
          message: t(documentMessages).onlyModeratorsFolders,
        });
      }

      const created = await request.data(async (ctx) => {
        const row = await documentsRepo.createFolder(ctx, {
          groupId: access.groupId,
          name: request.body.name,
          createdById: user.id,
        });
        if (row) return row;

        /**
         * THE NAME IS TAKEN. Re-read to say WHICH folder took it — the
         * spelling already on the shelf, which is rarely the one just typed
         * — so the screen can offer to open it instead of repeating the
         * refusal. `createFolder` answers a conflict with `null` rather than
         * throwing, precisely so this read can happen inside the same
         * transaction; an uncaught constraint violation would have aborted it.
         */
        const taken = await documentsRepo.findFolderByName(
          ctx,
          access.groupId,
          request.body.name,
        );
        throw new Problem("conflict", {
          message: taken
            ? t(documentMessages).folderNameTakenNamed(taken.name)
            : t(documentMessages).folderNameTaken,
        });
      });

      reply.code(201);
      return ok({ ...created, documentCount: 0 });
    },
  });

  defineRoute(app, {
    method: "PATCH",
    url: "/groups/:ref/documents/folders/:id",
    /** A WRITE, so the EXISTENCE rule and a 403 — as `POST …/documents`. */
    visibility: groupExists,
    summary: "Omdøb en mappe i gruppens dokumenter.",
    description:
      "GROUP ADMINS ONLY, deliberately stricter than the per-file writes: a " +
      "folder holds other members' files. IT RENAMES ONE ROW and moves no " +
      "file. Until OSO-716 a rename was an `UPDATE` over every file carrying " +
      "the old string, and renaming onto an existing name MERGED the two " +
      "folders — the only thing it could mean when a folder had no identity " +
      "apart from its name. Now that is a `409 conflict` naming the folder " +
      "that holds the name, and a merge is something a caller has to do on " +
      "purpose, file by file. `404` when the group has no such folder.",
    schema: { params: FolderParams, body: RenameFolderBodySchema },
    response: { data: DocumentFolderSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");

      const { access } = requireGroupScope(request);
      if (!canModerate(access)) {
        throw new Problem("forbidden", {
          message: t(documentMessages).onlyModeratorsFolders,
        });
      }

      return ok(
        await request.data(async (ctx) => {
          const renamed = await documentsRepo.renameFolder(
            ctx,
            access.groupId,
            request.params.id,
            request.body.name,
          );
          /**
           * THREE OUTCOMES, THREE ANSWERS. `undefined` is "no such folder in
           * this group" — checked AFTER the permission above, so a non-admin
           * cannot use it as an oracle — and `null` is "that name is taken",
           * which is a 409 rather than the silent merge this used to perform.
           */
          if (renamed === undefined) throw new Problem("notFound");
          if (renamed === null) {
            throw new Problem("conflict", {
              message: t(documentMessages).folderNameTaken,
            });
          }

          /**
           * READ THE COUNT BACK rather than reporting zero. The screen redraws
           * the card from this response, and a rename does not empty a folder.
           * The aggregate is `listDocumentFolders`, so the number here and the
           * number in the shelf cannot drift apart.
           */
          const folders = await documentsRepo.listDocumentFolders(
            ctx,
            access.groupId,
          );
          const row = folders.find((folder) => folder.id === renamed.id);
          /**
           * MISSING ONLY UNDER `MAX_FOLDERS` — a group with more than 200
           * folders where this one sorts past the cap. A count of zero on a
           * tab nobody can draw beats a 500 on a rename that succeeded.
           */
          return row ?? { ...renamed, documentCount: 0 };
        }),
      );
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/groups/:ref/documents/folders/:id",
    visibility: groupExists,
    summary: "Slet en mappe og filerne i den.",
    description:
      "GROUP ADMINS ONLY, as the rename. THE FILES IN THE FOLDER ARE DELETED " +
      "WITH IT (OSO-716) — including other members' — which is what the " +
      "screen's confirmation says before it asks, with the number of files in " +
      "the question. It used to be the opposite: a folder was a string on " +
      "those same files, so 'delete' could only set it to `NULL` and put them " +
      "back in the loose list, and the dialog had to explain that the files " +
      "survived. To keep the files, move them out first. The uploads behind " +
      "the deleted documents become reapable exactly as they do for " +
      "`DELETE /documents/{id}`. `404` when the group has no such folder.",
    schema: { params: FolderParams },
    response: { noContent: true },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");

      const { access } = requireGroupScope(request);
      if (!canModerate(access)) {
        throw new Problem("forbidden", {
          message: t(documentMessages).onlyModeratorsFolders,
        });
      }

      await request.data(async (ctx) => {
        /**
         * LOOKED UP FIRST, so a folder that is not there is a 404 rather than
         * a silent success: `deleteFolder` returns the number of FILES it
         * removed, and an empty folder legitimately removes none.
         */
        const folder = await documentsRepo.findFolder(
          ctx,
          access.groupId,
          request.params.id,
        );
        if (!folder) throw new Problem("notFound");

        await documentsRepo.deleteFolder(ctx, access.groupId, request.params.id);
      });
    },
  });

  /* the one document, at an address that does not expire */

  defineRoute(app, {
    method: "GET",
    url: "/documents/:id",
    /**
     * VIEWER-SCOPED, not group-prefixed and not `AUTHENTICATED`. There is no
     * `:ref` for a guard to apply the group rules to — the group comes from
     * the row, exactly as it does for the PATCH and the DELETE — and a PUBLIC
     * group's file is readable signed out, which is what the list already
     * does. The content rule is applied by `findDocumentById` itself.
     */
    visibility: VIEWER_SCOPED,
    summary: "Ét dokument, på en adresse der ikke udløber.",
    description:
      "THE PERMANENT ADDRESS OF A FILE (OSO-612). A document's `url` is a " +
      "SIGNED media URL with an `exp`, so a link copied out of the tab dies " +
      "at the deadline; and `GET /uploads/{id}/content`, which is permanent, " +
      "is keyed on the UPLOAD — which changes the moment somebody replaces " +
      "the file (OSO-610). This is keyed on the DOCUMENT and CARRIES NO " +
      "ACCESS OF ITS OWN: it looks up who is asking and answers the content " +
      "rule. `404` for everybody else — never 403, because the answer must " +
      "be byte-identical to a document that does not exist (D7), and a link " +
      "forwarded out of a private group must not confirm that the file is " +
      "there. Carries the GROUP, which the list rows deliberately do not: " +
      "somebody arriving on a link has not been told where the file lives.",
    schema: { params: DocumentIdParams },
    response: { data: DocumentDetailSchema },
    handler: async (request) => {
      const id = request.params.id;
      return ok(
        await request.data(async (ctx) => {
          const row = await documentsRepo.findDocumentById(ctx, id);
          // Absent, or in a group whose content this viewer may not read. One
          // answer for both (D7).
          if (!row) throw new Problem("notFound");

          const access = await groupsRepo.loadGroupAccess(ctx, row.groupId);
          if (!access) throw new Problem("notFound");

          const publicUploads = await publicTierSet(ctx, [row.uploadId]);
          return {
            // The SAME serializer the list uses, so a document read through
            // its own address and the same document read in the tab cannot be
            // assembled two different ways.
            ...serializeDocument(row, {
              access,
              viewerId: request.viewer.id,
              publicUploads,
            }),
            group: groupSummary({ id: row.groupId, name: row.groupName }),
          };
        }),
      );
    },
  });

  /* the write */

  defineRoute(app, {
    method: "POST",
    url: "/groups/:ref/documents",
    /**
     * EXISTENCE, not content — the same divergence `POST /groups/{ref}/posts`
     * makes and for the same reason (§1.5). A non-member of a PRIVATE group is
     * looking at that group's shell right now; answering their publish attempt
     * with a 404 would invent a secret out of a group in front of them. They
     * get `403 membershipRequired` from the handler — of a Skjult group too,
     * whose shell is just as visible by link (OSO-932).
     */
    visibility: groupExists,
    status: 201,
    summary: "Udgiv en fil i gruppens dokumenter.",
    description:
      "The upload must belong to the caller AND have been uploaded with " +
      "`scope: {type:'document', groupId}` for this group (§1.11) — otherwise " +
      "`422 attachmentNotOwned` with the offending field named. The one " +
      "exception is a FILE attached to a published, visible post or comment " +
      "in this group's own feed, which anybody who may publish here may " +
      "file, whoever uploaded it (OSO-1143; the post's `can.addToDocuments`). " +
      "A file the group's documents already hold is a `409 conflict` " +
      "(OSO-1255; the attachment's `inDocuments`). `title` " +
      "defaults to the file's own name. `folder` files it straight away; a " +
      "name that differs only in case from one the group already has is " +
      "folded into that one, so a tab does not grow three spellings of " +
      "\"Kurser\".",
    schema: { params: RefParams, body: CreateDocumentBodySchema },
    response: { data: DocumentSchema },
    handler: async (request, reply) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");

      const { access } = requireGroupScope(request);
      const body = request.body;

      /**
       * THE GROUP'S OWN RULE — OSO-717. Moderators and admins always; every
       * other active member only when the group has turned member uploads on,
       * which it has not by default.
       *
       * ONE PREDICATE, and it is the one `can.uploadDocument` on the group
       * document is computed from, so the button a client draws and the answer
       * this route gives cannot drift (D11).
       *
       * TWO REFUSALS, because they are two different situations to the person
       * reading them: a non-member is told to join, a member of a group that
       * does not allow it is told who can. Both are 403 — `membershipRequired`
       * keeps its meaning, and a member who IS one would be baffled by it.
       *
       * AN ACTIVE MEMBERSHIP ROW for the member arm, and nothing weaker: not
       * platform staff (ruling 3 removes the ambient superuser — a staff member
       * who needs to publish here can join), and an inherited parent admin
       * passes through `canModerate` instead.
       */
      if (!canUploadDocument(access)) {
        requireParticipation(access, t(documentMessages).memberToUpload);
        throw new Problem("forbidden", {
          message: t(documentMessages).onlyModeratorsUpload,
        });
      }

      const created = await request.data(async (ctx) => {
        // A file already shared in the group's feed (OSO-1143), whoever
        // uploaded it. Otherwise owned AND scope-compatible, refused with a
        // sentence each: see `requireOwnScopedUpload`, which the replace in
        // PATCH asks alone.
        const upload =
          (await documentsRepo.findGroupFileAttachment(
            ctx,
            body.uploadId,
            access.groupId,
          )) ??
          (await requireOwnScopedUpload(ctx, body.uploadId, access.groupId));

        // OSO-1255: one document per file. A second press on a feed file
        // made a second row for the same upload.
        if ((await documentsRepo.lockedDocumentForUpload(ctx, access.groupId, upload.id)) != null) {
          throw new Problem("conflict", { message: t(documentMessages).alreadyFiled });
        }

        /**
         * THE FOLDER HAS TO EXIST ALREADY — OSO-716.
         *
         * Publishing used to CREATE a folder as a side effect of naming one,
         * because naming one was all creating one could mean. Now a folder is
         * a row somebody made on purpose, so a `folderId` that is not this
         * group's is a 422 against the field rather than a fourth spelling of
         * "Kurser" minted by an upload.
         */
        const folderId = await resolveFolder(ctx, access.groupId, body.folderId);

        const id = await documentsRepo.createDocument(ctx, {
          groupId: access.groupId,
          uploadId: upload.id,
          uploadedById: user.id,
          title: (body.title ?? upload.originalFilename).slice(0, 200),
          folderId,
        });

        /**
         * READ IT BACK THROUGH THE SAME PATH THE LIST USES. A response
         * assembled from what was just written is a second serializer, and the
         * two drift — `routes/v1/posts.ts#readPostDetail` makes the argument
         * at length.
         */
        const row = await documentsRepo.findDocumentById(ctx, id);
        if (!row) throw new Problem("internalError");
        const publicUploads = await publicTierSet(ctx, [row.uploadId]);
        return serializeDocument(row, {
          access,
          viewerId: user.id,
          publicUploads,
        });
      });

      void reply.header("Location", `/api/v1/documents/${created.id}`);
      return ok(created);
    },
  });

  /* the move */

  defineRoute(app, {
    method: "PATCH",
    url: "/documents/:id",
    /** Not group-prefixed, exactly like the DELETE below it (§2.9 #79). */
    visibility: AUTHENTICATED,
    summary: "Flyt, omdøb eller udskift filen bag et dokument.",
    description:
      "The uploader, or somebody who administers the group — THE SAME " +
      "PREDICATE `can.delete` PUBLISHES, deliberately reused rather than " +
      "given a `can.move`/`can.rename`/`can.replace` of its own: a second " +
      "boolean that is always equal to the first is a contract that invites " +
      "drift, and a folder is not an access boundary (OSO-587). Every field " +
      "is optional and at least one is required — an omitted field is left " +
      "alone, so a rename never has to restate the folder. `folder: null` " +
      "takes the file out of every folder. A name differing only in case " +
      "from one the group already has is folded into that one. `title` is " +
      "the display name (OSO-611). `uploadId` REPLACES THE FILE IN PLACE " +
      "(OSO-610): the document keeps its id, title and folder, `filename` " +
      "and `filesize` follow the new upload, and the old one is left " +
      "unreferenced for the reaper — there is no version history. The new " +
      "upload must be the caller's own and scoped to THIS group's document " +
      "tab, or `422 attachmentNotOwned`.",
    schema: { params: DocumentIdParams, body: UpdateDocumentBodySchema },
    response: { data: DocumentSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const id = request.params.id;

      return ok(
        await request.data(async (ctx) => {
          const row = await documentsRepo.findDocumentById(ctx, id);
          // Absent, or in a group whose content this viewer may not read (D7).
          if (!row) throw new Problem("notFound");

          const access = await groupsRepo.loadGroupAccess(ctx, row.groupId);
          if (!access) throw new Problem("notFound");

          if (!documentCapabilities(row, access, user.id).delete) {
            throw new Problem("forbidden", {
              message: t(documentMessages).cannotChangeFile,
            });
          }

          /**
           * ABSENT IS "LEAVE IT ALONE", `null` IS "UNFILE IT". The schema
           * keeps `folder` `nullish` for exactly this, and the patch is built
           * with `hasOwn` rather than from truthiness so the two cannot
           * collapse into one — a rename that quietly moved the file out of
           * its folder is the bug on the other side of that shortcut.
           */
          const patch: {
            folderId?: number | null;
            title?: string;
            uploadId?: number;
          } = {};
          if (Object.hasOwn(request.body, "folderId")) {
            patch.folderId = await resolveFolder(
              ctx,
              row.groupId,
              request.body.folderId,
            );
          }
          if (request.body.title !== undefined) patch.title = request.body.title;
          /**
           * THE REPLACE — OSO-610. Same two requirements the publish makes, so
           * a file minted for another group cannot be swapped in here either,
           * and the group is the DOCUMENT'S own rather than one the caller
           * named: this route is not group-prefixed, and a replace must not be
           * able to move a file between groups.
           *
           * The OLD upload is left alone. Nothing points at it once this
           * lands, which is the same state a deleted document leaves its file
           * in and the state the FK-based reaper collects — there is no
           * version history by decision, so there is nothing to keep and
           * nothing to cascade.
           */
          if (request.body.uploadId !== undefined) {
            const upload = await requireOwnScopedUpload(
              ctx,
              request.body.uploadId,
              row.groupId,
            );
            patch.uploadId = upload.id;
          }
          await documentsRepo.updateDocument(ctx, id, patch);

          // Read back through the same path the list uses, so the changed row
          // and a listed row cannot be assembled by two serializers.
          const moved = await documentsRepo.findDocumentById(ctx, id);
          if (!moved) throw new Problem("internalError");
          const publicUploads = await publicTierSet(ctx, [moved.uploadId]);
          return serializeDocument(moved, {
            access,
            viewerId: user.id,
            publicUploads,
          });
        }),
      );
    },
  });

  /* the delete */

  defineRoute(app, {
    method: "DELETE",
    url: "/documents/:id",
    /**
     * NOT GROUP-PREFIXED (§2.9 #79), so there is no guard to apply the group
     * rules and the handler applies them itself — exactly as `DELETE
     * /posts/{id}` does. `findDocumentById` carries `groupVisible`, so a
     * document in a group the caller may not read is simply absent.
     */
    visibility: AUTHENTICATED,
    summary: "Fjern en fil fra gruppens dokumenter.",
    description:
      "The uploader, or somebody who administers the group (§2.9 #79). The " +
      "UPLOAD is not deleted — `documents.upload_id` is ON DELETE RESTRICT " +
      "and removing the document is what makes the file reapable (§1.11).",
    schema: { params: DocumentIdParams },
    response: { noContent: true },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const id = request.params.id;

      await request.data(async (ctx) => {
        const row = await documentsRepo.findDocumentById(ctx, id);
        // Absent, or in a group whose content this viewer may not read. One
        // answer for both (D7).
        if (!row) throw new Problem("notFound");

        const access = await groupsRepo.loadGroupAccess(ctx, row.groupId);
        if (!access) throw new Problem("notFound");

        /**
         * A 403 AND NOT A 404, because the caller can already SEE this row —
         * they just read it through the same content rule (§1.5). The
         * predicate is `documentCapabilities`, which is the same function that
         * produced `can.delete` on the row they are looking at; a button that
         * is drawn is a button that works (D11).
         */
        if (!documentCapabilities(row, access, user.id).delete) {
          throw new Problem("forbidden", {
            message: t(documentMessages).cannotRemoveFile,
          });
        }

        await documentsRepo.deleteDocumentById(ctx, id);
      });
    },
  });
}

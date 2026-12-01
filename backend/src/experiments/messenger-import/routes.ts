import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { config } from "../../config.ts";
import { groupChatRepo, groupFeaturesRepo, groupsRepo, messengerImportRepo } from "../../data/index.ts";
import type { DataContext } from "../../data/index.ts";
import type { ImportRow } from "../../data/messenger-import.ts";
import { hashToken } from "../../auth/tokens.ts";
import {
  AUTHENTICATED,
  defineRoute,
  groupExists,
  PUBLIC,
} from "../../http/define-route.ts";
import { ok } from "../../http/envelope.ts";
import { requireGroupScope } from "../../http/group-scope.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import { messengerClaimUrl } from "../../modules/auth/links.ts";
import { activeKeyId } from "../../crypto/keys.ts";
import type { GroupAccessRow } from "../../data/groups.ts";
import { messengerClaimTokenFor } from "../../modules/auth/tokens.ts";
import { canAdminister } from "../../modules/groups/access.ts";
import { enqueue, QUEUES } from "../../modules/notifications/queue.ts";
import { userSummary } from "../../modules/users/serialize.ts";
import { buildGroupLinkActivationEmail, buildGroupLinkExistingUserEmail } from "../../modules/mail/index.ts";
import { GroupInviteLinkRegistrationBodySchema, InviteLinkSchema } from "../../schemas/invites.ts";
import { signUpThroughLink } from "../../routes/v1/invite-links.ts";
import { reportError } from "../../sentry.ts";
import { ensureConversationKey } from "../../crypto/dm/keys.ts";
import { importItemRef, sealNullable } from "../../modules/dms/sealed.ts";
import importMessages from "./messages.ts";
import {
  CommitMessengerImportBodySchema,
  CreateMessengerImportBodySchema,
  MessengerClaimedSchema,
  MessengerClaimSchema,
  MessengerImportAuthorBodySchema,
  MessengerImportItemsBodySchema,
  MessengerImportMediaBodySchema,
  MessengerImportSchema,
} from "./schemas.ts";

/**
 * A GROUP'S OWN CHAT, SEEDED FROM MESSENGER — OSO-1016
 *
 * The per-group experiment `messenger_import`. Spec:
 * theta-internal/plans/superpowers/specs/2026-10-12-messenger-import.md.
 *
 *   (the group's chat itself is core: routes/v1/group-chat.ts — any group's admin turns it on)
 *   GET/POST /groups/{ref}/messenger-import the import page: the latest import / a new draft
 *   PUT  /messenger-imports/{id}/items      staged messages, in batches
 *   PUT  /messenger-imports/{id}/media      one uploaded file, by its path in the export
 *   PUT  /messenger-imports/{id}/authors/{authorId}       map a name to a member
 *   POST /messenger-imports/{id}/authors/{authorId}/link  the name's claim link
 *   POST /messenger-imports/{id}/commit     → the job (modules/notifications/messenger-import.ts)
 *   DELETE /messenger-imports/{id}          discard a draft, or undo a committed import
 *   GET/POST /messenger-claims/{token}      the claim link's page and its redemption
 *   POST /messenger-claims/{token}/registrations  an account through the claim link
 *
 * AN IMPORT IS ITS GROUP'S ADMINS' ALONE. RLS (drizzle/0097) hides every row
 * from anybody else, so an id that is not theirs is a 404 like one that does
 * not exist; the routes check admin and the experiment on top of that so the
 * refusal says why.
 */

const RefParams = z.object({ ref: z.string().min(1).meta({ description: "Group id or slug" }) });
const IdParams = z.object({ id: z.coerce.number().int().positive() });
const AuthorParams = IdParams.extend({ authorId: z.coerce.number().int().positive() });
/** Not shape-checked, for the reason `invites.ts` gives: a 400 would be a hint. */
const TokenParams = z.object({ token: z.string().min(1).max(512) });

const ItemsResultSchema = z
  .object({ receivedCount: z.number().int().nonnegative() })
  .meta({ id: "MessengerImportItemsResult" });

/**
 * A FILE'S REGISTRATION ANSWERS SMALL. It used to answer with the whole import
 * — every uploaded path in it — so a 2,374-file thread downloaded ~200 KB of
 * paths per photo near the end. The uploader reads the import once when it
 * is done instead.
 */
const MediaResultSchema = z
  .object({
    uploadedCount: z.number().int().nonnegative(),
    mediaBytes: z.number().int().nonnegative(),
    processingCount: z.number().int().nonnegative(),
  })
  .meta({ id: "MessengerImportMediaResult" });

/**
 * AN ADMIN WHO IS A MEMBER. An inherited parent-group admin administers the
 * group without a membership, so without a seat in its chat: they could not
 * see the chat, upload into it, or read what they imported. The import is for
 * the group's own admins, and the page says so.
 */
function canImport(access: GroupAccessRow): boolean {
  return canAdminister(access) && access.status === "active";
}

async function featureOn(ctx: DataContext, groupId: number): Promise<boolean> {
  return groupFeaturesRepo.hasFeature(ctx, groupId, "messenger_import");
}

function maxBytes(): number {
  return config().MESSENGER_IMPORT_MAX_BYTES;
}

async function buildImport(ctx: DataContext, row: ImportRow) {
  const draft = row.status === "draft";
  const [progress, authors, imported] = await Promise.all([
    messengerImportRepo.importProgress(ctx, row.id),
    messengerImportRepo.authorsOf(ctx, row.id),
    row.status === "done" ? messengerImportRepo.importedMessageCount(ctx, row.id) : Promise.resolve(null),
  ]);
  return {
    id: row.id,
    conversationId: row.conversationId,
    status: row.status,
    source: row.source,
    threadKey: row.threadKey,
    title: row.title,
    messageCount: row.messageCount,
    receivedCount: progress.itemCount,
    importedCount: imported,
    uploadedPaths: draft ? progress.uploadedPaths : [],
    mediaBytes: draft ? progress.mediaBytes : row.mediaBytes,
    maxMediaBytes: maxBytes(),
    processingCount: progress.processingCount,
    fileCount: draft ? progress.fileCount : 0,
    // `sizes` holds exactly the registered files a staged message carries.
    uploadedFileCount: draft ? progress.sizes.size : 0,
    error: row.error,
    authors: authors.map((a) => ({
      id: a.id,
      name: a.name,
      user: a.user ? userSummary(a.user) : null,
      messageCount: a.messageCount,
      claimedAt: a.claimedAt?.toISOString() ?? null,
      hasClaimLink: row.status === "done" && a.user == null && a.claim != null,
    })),
    createdAt: row.createdAt.toISOString(),
    committedAt: row.committedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt.toISOString(),
    can: {
      commit: draft && progress.itemCount === row.messageCount && progress.processingCount === 0,
      discard: draft || row.status === "failed",
      undo: row.status === "done",
    },
  };
}

/**
 * The import, visible (RLS: an admin of its group) and its experiment still on
 * — and the viewer one who may import (`canImport`), the same gate as the
 * group's own routes. RLS admits an inherited parent-group admin and the site's
 * staff too, who have no seat in the chat; reaching the import by its id must
 * not be the way round the group page's 403.
 */
async function requireImport(ctx: DataContext, id: number): Promise<ImportRow> {
  const row = await messengerImportRepo.findImport(ctx, id);
  if (!row || !(await featureOn(ctx, row.groupId))) throw new Problem("notFound");
  const access = await groupsRepo.loadGroupAccess(ctx, row.groupId);
  if (!access || !canImport(access)) {
    throw new Problem("forbidden", { message: t(importMessages).onlyAdmins });
  }
  return row;
}

function requireDraft(row: ImportRow): void {
  if (row.status !== "draft") {
    throw new Problem("conflict", { message: t(importMessages).notADraft });
  }
}

export async function messengerImportRoutes(app: FastifyInstance): Promise<void> {
  /* -------------------------------------------------------- the import */

  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/messenger-import",
    visibility: groupExists,
    summary: "Gruppens seneste Messenger-import.",
    description: "Group admins, experiment on. The latest import in any state, or `null`.",
    schema: { params: RefParams },
    response: { data: MessengerImportSchema.nullable() },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      if (!canImport(access)) {
        throw new Problem("forbidden", { message: t(importMessages).onlyAdmins });
      }
      return ok(
        await request.data(async (ctx) => {
          if (!(await featureOn(ctx, access.groupId))) throw new Problem("notFound");
          const row = await messengerImportRepo.latestImport(ctx, access.groupId);
          return row ? buildImport(ctx, row) : null;
        }),
      );
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/groups/:ref/messenger-import",
    visibility: groupExists,
    status: 201,
    summary: "Start en Messenger-import.",
    description:
      "Group admins, experiment on. Creates the group's chat if it does not " +
      "exist yet. Refused (409) while the chat has messages — an import only " +
      "SEEDS an empty chat — or while another import is live. The same thread " +
      "picked again (`threadKey`) answers the existing draft, so an upload " +
      "that was interrupted resumes.",
    schema: { params: RefParams, body: CreateMessengerImportBodySchema },
    response: { data: MessengerImportSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      if (!canImport(access)) {
        throw new Problem("forbidden", { message: t(importMessages).onlyAdmins });
      }
      const body = request.body;
      return ok(
        await request.data(async (ctx) => {
          if (!(await featureOn(ctx, access.groupId))) throw new Problem("notFound");
          const existing = await messengerImportRepo.latestImport(ctx, access.groupId);
          if (existing?.status === "draft" && existing.threadKey === body.threadKey) {
            return buildImport(ctx, existing);
          }
          if (existing && ["draft", "committing", "done"].includes(existing.status)) {
            throw new Problem("conflict", { message: t(importMessages).anotherImport });
          }
          for (const a of body.authors) {
            if (a.userId != null && !(await messengerImportRepo.isActiveMember(ctx, access.groupId, a.userId))) {
              throw new Problem("validationFailed", { message: t(importMessages).notAMember });
            }
          }
          const chatId =
            (await groupChatRepo.groupChatFor(ctx, access.groupId))?.id ??
            (await groupChatRepo.createGroupChat(ctx, access.groupId));
          const id = await messengerImportRepo.createImport(ctx, {
            groupId: access.groupId,
            conversationId: chatId,
            createdById: user.id,
            source: body.source,
            threadKey: body.threadKey,
            title: body.title,
            messageCount: body.messageCount,
            authors: body.authors,
          });
          // Two admins starting two imports at once: the index lets one through.
          if (id == null) throw new Problem("conflict", { message: t(importMessages).anotherImport });
          return buildImport(ctx, (await messengerImportRepo.findImport(ctx, id))!);
        }),
      );
    },
  });

  defineRoute(app, {
    method: "PUT",
    url: "/messenger-imports/:id/items",
    visibility: AUTHENTICATED,
    summary: "Send en portion beskeder til en Messenger-import.",
    description:
      "Up to 2,000 staged messages by position (`idx`, 0-based, oldest " +
      "first). Idempotent: a batch sent twice overwrites itself. Every " +
      "`sender` and reaction `actor` must be one of the draft's names.",
    schema: { params: IdParams, body: MessengerImportItemsBodySchema },
    response: { data: ItemsResultSchema },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      return ok(
        await request.data(async (ctx) => {
          const row = await requireImport(ctx, request.params.id);
          requireDraft(row);
          const names = new Set(await messengerImportRepo.authorNamesOf(ctx, row.id));
          for (const item of request.body.items) {
            if (item.idx >= row.messageCount) {
              throw new Problem("validationFailed", { message: t(importMessages).beyondThread });
            }
            for (const name of [item.sender, ...item.reactions.map((r) => r.actor)]) {
              if (!names.has(name)) {
                throw new Problem("validationFailed", { message: t(importMessages).unknownName(name) });
              }
            }
          }
          // DM TEXT FROM THE START (DM spec §2): sealed under the chat's key
          // as it is staged, not only once it is a message.
          const key = await ensureConversationKey(ctx, row.conversationId);
          await messengerImportRepo.upsertItems(
            ctx,
            row.id,
            request.body.items.map((i) => ({
              idx: i.idx,
              authorName: i.sender,
              sentAt: new Date(i.sentAt),
              body: sealNullable(key, importItemRef(row.id, i.idx, row.conversationId), i.text),
              media: i.media,
              reactions: i.reactions,
            })),
          );
          return { receivedCount: await messengerImportRepo.itemCountOf(ctx, row.id) };
        }),
      );
    },
  });

  defineRoute(app, {
    method: "PUT",
    url: "/messenger-imports/:id/media",
    visibility: AUTHENTICATED,
    summary: "Knyt en uploadet fil til en Messenger-import.",
    description:
      "The file goes up through `POST /uploads` (or `/uploads/video`) with " +
      "scope `{type: \"conversation\", id: <the group's chat>}`; this records " +
      "which export path it is. The path must be one a staged message " +
      "carries. Refused with 413 past `maxMediaBytes`. Answers with the " +
      "import's file totals, not the import: read that with " +
      "`GET /groups/{ref}/messenger-import` when the files are done.",
    schema: { params: IdParams, body: MessengerImportMediaBodySchema },
    response: { data: MediaResultSchema },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const { path, uploadId } = request.body;
      return ok(
        await request.data(async (ctx) => {
          const row = await requireImport(ctx, request.params.id);
          requireDraft(row);
          const upload = await messengerImportRepo.ownUpload(ctx, uploadId);
          if (
            !upload ||
            upload.status === "failed" ||
            upload.scopeType !== "conversation" ||
            upload.scopeId !== row.conversationId
          ) {
            throw new Problem("validationFailed", { message: t(importMessages).wrongUpload });
          }
          if (!(await messengerImportRepo.itemsReferencePath(ctx, row.id, path))) {
            throw new Problem("validationFailed", { message: t(importMessages).notInThread });
          }
          const progress = await messengerImportRepo.importProgress(ctx, row.id);
          const replaced = progress.sizes.get(path) ?? 0;
          if (progress.mediaBytes - replaced + upload.filesize > maxBytes()) {
            throw new Problem("payloadTooLarge", {
              message: t(importMessages).tooMuchMedia((maxBytes() / 1024 ** 3).toFixed(1)),
            });
          }
          await messengerImportRepo.addMedia(ctx, row.id, path, uploadId);
          const after = await messengerImportRepo.importProgress(ctx, row.id);
          return {
            uploadedCount: after.uploadedPaths.length,
            mediaBytes: after.mediaBytes,
            processingCount: after.processingCount,
          };
        }),
      );
    },
  });

  defineRoute(app, {
    method: "PUT",
    url: "/messenger-imports/:id/authors/:authorId",
    visibility: AUTHENTICATED,
    summary: "Kobl et Messenger-navn til et medlem.",
    description:
      "`userId` must be an active member of the group, or `null` for nobody. " +
      "On a draft it is only the mapping. On a committed import the name's " +
      "messages and reactions move to the new person, and an unmapped name " +
      "gets a (new) claim link.",
    schema: { params: AuthorParams, body: MessengerImportAuthorBodySchema },
    response: { data: MessengerImportSchema },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const { userId } = request.body;
      return ok(
        await request.data(async (ctx) => {
          const row = await requireImport(ctx, request.params.id);
          const author = await messengerImportRepo.findAuthor(ctx, request.params.authorId);
          if (!author || author.importId !== row.id) throw new Problem("notFound");
          if (userId != null && !(await messengerImportRepo.isActiveMember(ctx, row.groupId, userId))) {
            throw new Problem("validationFailed", { message: t(importMessages).notAMember });
          }
          if (row.status === "draft") {
            await messengerImportRepo.setDraftAuthorUser(ctx, author.id, userId);
          } else if (row.status === "done") {
            await messengerImportRepo.remapAuthor(ctx, author.id, userId);
            if (userId == null) {
              const kid = activeKeyId();
              await messengerImportRepo.issueClaimToken(ctx, author.id, (nonce) => ({
                hash: hashToken(messengerClaimTokenFor(author.id, nonce, kid)),
                kid,
              }));
            } else {
              await messengerImportRepo.revokeClaimToken(ctx, author.id);
            }
          } else {
            throw new Problem("conflict", { message: t(importMessages).notADraft });
          }
          return buildImport(ctx, (await messengerImportRepo.findImport(ctx, row.id))!);
        }),
      );
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/messenger-imports/:id/authors/:authorId/link",
    visibility: AUTHENTICATED,
    summary: "Invitationslinket for et Messenger-navn.",
    description:
      "The single-use link that lets the person behind an unmapped name join " +
      "the group and take over its messages. Asked for one at a time, never " +
      "listed (A9) — the URL is a credential.",
    schema: { params: AuthorParams },
    response: { data: InviteLinkSchema },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      return ok(
        await request.data(async (ctx) => {
          const row = await requireImport(ctx, request.params.id);
          const author = (await messengerImportRepo.authorsOf(ctx, row.id)).find(
            (a) => a.id === request.params.authorId,
          );
          if (!author) throw new Problem("notFound");
          if (row.status !== "done" || author.user != null || !author.claim) {
            throw new Problem("conflict", { message: t(importMessages).noLink });
          }
          // Under the key it was minted with: a rotation since must not change the link.
          return { url: messengerClaimUrl(messengerClaimTokenFor(author.id, author.claim.nonce, author.claim.kid)) };
        }),
      );
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/messenger-imports/:id/commit",
    visibility: AUTHENTICATED,
    summary: "Importér beskederne i gruppechatten.",
    description:
      "`consent: true` is the importer's word that everybody in the chat is " +
      "OK with it. Every message must have arrived and no video may still be " +
      "transcoding (409 otherwise). Answers `committing`; the job lands the " +
      "whole thread in one transaction, silently — no push, no email, and " +
      "everybody's read marker is set past it.",
    schema: { params: IdParams, body: CommitMessengerImportBodySchema },
    response: { data: MessengerImportSchema },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const id = request.params.id;
      await request.data(async (ctx) => {
        const row = await requireImport(ctx, id);
        requireDraft(row);
        const progress = await messengerImportRepo.importProgress(ctx, row.id);
        if (progress.itemCount !== row.messageCount) {
          throw new Problem("conflict", { message: t(importMessages).incomplete });
        }
        if (progress.processingCount > 0) {
          throw new Problem("conflict", {
            message: t(importMessages).stillProcessing(progress.processingCount),
          });
        }
        if (!(await messengerImportRepo.markCommitting(ctx, row.id))) {
          throw new Problem("conflict", { message: t(importMessages).notADraft });
        }
      });
      try {
        // After the commit, like the data export: a job for a rolled-back row finds nothing.
        // Retries are for a worker that died mid-commit; see the job's header.
        await enqueue(
          QUEUES.messengerImport,
          { importId: id },
          { retryLimit: 2, singletonKey: `messenger-import-${id}`, expireInSeconds: 60 * 60 },
        );
      } catch (error) {
        reportError(error, { requestId: request.id, where: "messenger-import-enqueue" });
        await request.data((ctx) => messengerImportRepo.revertCommitting(ctx, id));
        throw new Problem("internalError", { message: t(importMessages).notStarted });
      }
      return ok(await request.data(async (ctx) => buildImport(ctx, await requireImport(ctx, id))));
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/messenger-imports/:id",
    visibility: AUTHENTICATED,
    summary: "Kassér eller fortryd en Messenger-import.",
    description:
      "A draft or a failed commit is thrown away (answers `null`). A " +
      "committed import is UNDONE: exactly its messages leave the chat, with " +
      "their files and reactions; anything written in the chat since stays " +
      "(answers the import, now `undone`).",
    schema: { params: IdParams },
    response: { data: MessengerImportSchema.nullable() },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      return ok(
        await request.data(async (ctx) => {
          const row = await requireImport(ctx, request.params.id);
          if (row.status === "done") {
            await messengerImportRepo.undoImport(ctx, row.id);
            return buildImport(ctx, (await messengerImportRepo.findImport(ctx, row.id))!);
          }
          if (!(await messengerImportRepo.discardImport(ctx, row.id))) {
            throw new Problem("conflict", { message: t(importMessages).notADraft });
          }
          return null;
        }),
      );
    },
  });

  /* --------------------------------------------------- the claim link */

  defineRoute(app, {
    method: "GET",
    url: "/messenger-claims/:token",
    visibility: PUBLIC,
    summary: "Hvad et Messenger-invitationslink gør krav på.",
    description:
      "For the link's holder, signed in or not: the group's name, the " +
      "Messenger name and how many messages it wrote. 404 for a link that " +
      "is used, unknown, or whose import was undone.",
    schema: { params: TokenParams },
    response: { data: MessengerClaimSchema },
    handler: async (request) => {
      const info = await request.data((ctx) =>
        messengerImportRepo.claimInfo(ctx, hashToken(request.params.token)),
      );
      if (!info) throw new Problem("notFound");
      return ok(info);
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/messenger-claims/:token",
    visibility: AUTHENTICATED,
    summary: "Gør krav på beskederne fra et Messenger-navn.",
    description:
      "The signed-in viewer becomes the name: they join the group (the link " +
      "is the admin's invitation, so there is no approval step — a ban still " +
      "refuses, 403), and its messages and reactions become theirs. Single-use.",
    schema: { params: TokenParams },
    response: { data: MessengerClaimedSchema },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const hash = hashToken(request.params.token);
      return ok(
        await request.data(async (ctx) => {
          if (!(await messengerImportRepo.claimInfo(ctx, hash))) throw new Problem("notFound");
          const groupId = await messengerImportRepo.claim(ctx, hash);
          const chat = await groupChatRepo.groupChatFor(ctx, groupId);
          return { groupId, conversationId: chat?.id ?? null };
        }),
      );
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/messenger-claims/:token/registrations",
    unverified: "allowed",
    visibility: PUBLIC,
    status: 202,
    summary: "Opret konto via et Messenger-invitationslink.",
    description:
      "The claim link is the admin's invitation into the group, so it opens " +
      "a signup the way a group's open link does — the same code " +
      "(`signUpThroughLink`): 202 and an empty body for every outcome, the " +
      "account created INACTIVE and without a password, and the activation " +
      "mail is the proof. The mail's link comes back to the claim page, where " +
      "the new member takes the name (and joins) with the one button a " +
      "signed-in holder gets. Nothing is claimed or joined here: the form is " +
      "filled in by whoever holds the link. 404 for a used or unknown link.",
    schema: { params: TokenParams, body: GroupInviteLinkRegistrationBodySchema },
    response: { data: z.null() },
    handler: async (request) => {
      const claimPage = messengerClaimUrl(request.params.token);
      await signUpThroughLink(request, request.params.token, {
        find: (ctx, hash) => messengerImportRepo.claimInfo(ctx, hash),
        existingUserMail: (target, to) =>
          buildGroupLinkExistingUserEmail({ to, groupName: target.groupName, url: claimPage }),
        activationMail: (target, to, url) =>
          buildGroupLinkActivationEmail({
            to,
            groupName: target.groupName,
            // After the password, back to the claim (`/login/opret-konto/[token]`).
            url: `${url}?next=${encodeURIComponent(new URL(claimPage).pathname)}`,
          }),
      });
      return ok(null);
    },
  });
}

import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { ContentReportRow } from "../../data/content-reports.ts";
import type { DataContext } from "../../data/context.ts";
import { contentRepo, contentReportsRepo, usersRepo } from "../../data/index.ts";
import {
  cursorFingerprint,
  decodeCursor,
  limitOf,
  pageInfo,
  paginationFields,
} from "../../http/cursor.ts";
import { AUTHENTICATED, defineRoute, STAFF } from "../../http/define-route.ts";
import { ok, okPage } from "../../http/envelope.ts";
import { once, requestFingerprint, requireIdempotencyKey } from "../../http/idempotency.ts";
import { Problem } from "../../http/problems.ts";
import { requireSiteAdmin } from "../../http/site-admin.ts";
import { t } from "../../lib/i18n.ts";
import conversationMessages from "../../messages/conversations.ts";
import postMessages from "../../messages/posts.ts";
import { viewerForPost } from "../../modules/content/postViewer.ts";
import { requireReadableThread } from "../../modules/content/thread-access.ts";
import { refuseEventCard } from "../../modules/events/announcement.ts";
import { groupPath } from "../../modules/groups/path.ts";
import { notifyIllegalContentReported } from "../../modules/moderation/illegal-report-alert.ts";
import {
  AdminContentReportSchema,
  ContentReportReceiptSchema,
  CreateContentReportBodySchema,
  type AdminContentReport,
} from "../../schemas/content-reports.ts";

/**
 * ULOVLIGT INDHOLD — OSO-1594 (grilled with Niels 24 Nov 2026, OSO-1587).
 *
 * The Anmeld form starts with one choice. "Bryder gruppens regler" is
 * `POST /posts/{id}/flags`, the group's own queue, unchanged. "Ulovligt
 * indhold" is this file: the report goes to THETA'S STAFF with one of six
 * categories, and the group's admins and moderators are told nothing. It is
 * stored in a table of its own (`content_reports`, drizzle/0155) that no
 * group queue, count or notification reads, and RLS admits only the reporter
 * and a site admin.
 *
 * The staff half here is read-only, the minimum for a report not to vanish:
 * the list on `/admin/reports`. Viewing the content, removing it, dismissing
 * and the notices are OSO-1595.
 *
 * A report is kept when what it is about is not: the group deleted (a hard
 * delete, its posts with it), the post gone, the reporter's account erased.
 * The row carries what it needs to still mean something (data/content-reports.ts).
 *
 * (An illegal DM report is `POST /conversations/{id}/reports` with a
 * `category`, and lands in the staff DM queue: ./conversations.ts.)
 */

/** A day's reports from one person: each one mails the operator. */
const REPORTS_PER_DAY = 20;

const PostIdParams = z.object({ id: z.coerce.number().int().positive() });

const QueueQuery = z.strictObject({ ...paginationFields });

export async function contentReportRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "POST",
    url: "/posts/:id/reports",
    // As a rule report and a DM report: open to an unverified account (OSO-1577).
    unverified: "allowed",
    visibility: AUTHENTICATED,
    status: 201,
    summary: "Anmeld et opslag eller en kommentar til Theta som ulovligt indhold.",
    description:
      "OSO-1594. Goes to Theta's site admins (`GET /admin/content-reports`), " +
      "never to the group's admins or moderators, who are told nothing, and " +
      "mails the operator the category without the content. Anybody signed " +
      "in who can READ the post or comment may file one, a member or not, a " +
      "moderator too; an unreadable one is the 404 of a missing one, and your " +
      "own is 403. `category: other` needs a `text` (422). One per person per " +
      "post or comment: a second is `409 conflict`. It is separate from " +
      "`POST /posts/{id}/flags`, so the same person may file both. Capped at " +
      "20 a day. Requires an `Idempotency-Key`, as a rule report: a retried " +
      "request gets the stored receipt, not the 409.",
    schema: { params: PostIdParams, body: CreateContentReportBodySchema },
    response: { data: ContentReportReceiptSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const postId = request.params.id;
      const { category } = request.body;
      const text = (request.body.text ?? "").trim() || null;
      if (category === "other" && text == null) {
        throw new Problem("validationFailed", { message: t(postMessages).illegalOtherNeedsText });
      }

      const key = requireIdempotencyKey(request);
      const requestHash = requestFingerprint(request);

      const created = await request.data(async (ctx) =>
        once(ctx, { userId: user.id, key, requestHash, status: 201 }, async () => {
          /**
           * WHAT THE REPORTER CAN READ, and nothing else: the read's own
           * lookup (a public post too, as `GET /posts/{id}`) and the read's
           * own rule for a held or hidden thread. Checked before the
           * duplicate, so neither answer says whether an unreadable id exists.
           */
          const post = await contentRepo.findPostForWrite(ctx, postId, { allowPublic: true });
          if (!post || post.deletedAt) throw new Problem("notFound");
          const viewer = await viewerForPost(ctx, post, user.id);
          await requireReadableThread(ctx, post, viewer);
          // An event's card is not reported; the event is moderated as one (OSO-1209).
          refuseEventCard(post);
          if (post.authorId === user.id) {
            throw new Problem("forbidden", { message: t(postMessages).cannotReportOwn });
          }

          const duplicate = () => new Problem("conflict", { message: t(postMessages).alreadyReported });
          if (await contentReportsRepo.reportExists(ctx, postId, user.id)) throw duplicate();

          const since = new Date(Date.now() - 24 * 60 * 60 * 1000);
          if ((await contentReportsRepo.countCreatedSince(ctx, user.id, since)) >= REPORTS_PER_DAY) {
            throw new Problem("rateLimited", {
              message: t(conversationMessages).reportsPerDay(REPORTS_PER_DAY),
            });
          }

          const row = await contentReportsRepo.createReport(ctx, {
            postId,
            rootPostId: post.rootId,
            kind: post.parentId == null ? "post" : "comment",
            groupId: post.groupId,
            eventId: post.containerType === "event" ? post.containerId : null,
            userId: user.id,
            // Stored for an anonymous post too: it only keeps a report from its own subject's eyes.
            reportedUserId: post.authorId,
            category,
            body: text,
          });
          // The index refused it: a second request racing the first.
          if (!row) throw duplicate();

          await notifyIllegalContentReported(ctx, request.log, {
            subject: row.kind,
            category,
            // Site admins are only mailed when no operator is set, and then never about themselves.
            involved: [user.id, post.authorId],
          });
          return { id: row.id, status: row.status, createdAt: row.createdAt.toISOString() };
        }),
      );
      return ok(created.result, created.replay ? { idempotentReplay: true } : {});
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/admin/content-reports",
    visibility: STAFF,
    tier: "internal",
    summary: "Thetas kø af opslag og kommentarer anmeldt som ulovligt indhold.",
    description:
      "Site admins only (OSO-1594). Cursor-paged on `(createdAt DESC, id " +
      "DESC)`. Read-only for now: who reported, the category, their words, " +
      "which group and where the content is. Not the content, not its " +
      "author, and no verdict yet (OSO-1595). A report about the reader's own " +
      "content is never listed to them. A report stays listed after its " +
      "group, its post or its reporter's account is deleted.",
    schema: { querystring: QueueQuery },
    response: { collection: AdminContentReportSchema },
    handler: async (request) => {
      requireSiteAdmin(request);
      const limit = limitOf(request.query);
      const fingerprint = cursorFingerprint("staffContentReports", request.viewer.id ?? 0);
      const after = request.query.cursor ? decodeCursor(request.query.cursor, fingerprint) : null;

      const result = await request.data(async (ctx) => {
        const page = await contentReportsRepo.listReportsPage(ctx, { limit, after });
        return { page, items: await serialize(ctx, page.rows) };
      });
      return okPage(
        result.items,
        pageInfo({ limit, hasMore: result.page.hasMore, fingerprint, last: result.page.last }),
      );
    },
  });
}

/** The content's own page: its thread's, with the comment named when it is one. */
function permalinkOf(row: ContentReportRow): string {
  const page =
    row.eventId != null
      ? `/begivenheder/${row.eventId}/opslag/${row.rootPostId}`
      : groupPath(row.groupId, `/opslag/${row.rootPostId}`);
  return row.kind === "post" ? page : `${page}#kommentar-${row.postId}`;
}

async function serialize(ctx: DataContext, rows: ContentReportRow[]): Promise<AdminContentReport[]> {
  const users = await usersRepo.userSummariesByIds(
    ctx,
    rows.map((r) => r.reportedById).filter((id): id is number => id != null),
  );
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    postId: row.postId,
    permalink: permalinkOf(row),
    group: { id: row.groupId, name: row.groupName },
    category: row.category,
    text: row.body,
    createdAt: row.createdAt.toISOString(),
    reportedBy: row.reportedById == null ? null : (users.get(row.reportedById) ?? null),
  }));
}

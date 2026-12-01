import { z } from "zod";
import { connectedAppsRepo, contentRepo, withData } from "../../../data/index.ts";
import type { ConnectedAppRow } from "../../../data/interop.ts";
import { Problem } from "../../../http/problems.ts";
import { t } from "../../../lib/i18n.ts";
import messages from "../../../messages/interop.ts";
import { createComment } from "../../content/comment.ts";
import { extractPolls } from "../../content/legacy.ts";
import { viewerForPost } from "../../content/postViewer.ts";
import { requireReadableThread } from "../../content/thread-access.ts";
import { AppAuthorSchema, appAuthor, postUrl, requireAppConsent, requireAppMember } from "./posts.ts";

/**
 * `POST /api/v1/app/posts/:id/comments` — A CONNECTED APP WRITES A COMMENT
 * (OSO-1192), as a consenting member or as its own bot, on the same terms as
 * `POST /app/posts`.
 *
 * THE PARENT IS THE URL, as on `POST /posts/{id}/comments`: a root post's id
 * is a comment on it, a comment's id a reply. The write itself is that
 * route's own `createComment` (compose, moderation, insert, flag, notify,
 * `publishPost`, read mark), so the two cannot drift. What is the App API's
 * own comes FIRST, in this order, so the app gets the App API's answers:
 *
 *  1. a repeat of an earlier `externalId` answers `200` with the comment the
 *     first attempt made (below), whatever has changed since. App-scoped:
 *     nothing about the parent or the author is read for it;
 *  2. for a person: a live consent that includes `posts`
 *     (`requireAppConsent`), else `403 userNotEligible`. BEFORE anything is
 *     read as them: the parent below is read under their RLS, and a post in
 *     a private group they are not in is invisible to them, so reading it
 *     first would tell a member (403) from a non-member (404) without their
 *     consent;
 *  3. the parent's group is one the app is installed in, else `404`;
 *  4. a group post, not an event's discussion (its own access rules), else `404`;
 *  5. the thread is readable by the author (`requireReadableThread`), else
 *     `404`. Read as the author throughout, so a post they cannot see is not
 *     there at all, and 3, 4 and 5 are one indistinguishable answer;
 *  6. for a person: an active, unsuspended membership (`requireAppMember`),
 *     else `403 userNotEligible`. After the read, as in the route;
 *  7. a `[poll]` block is a `400`, as on `POST /app/posts`;
 *  8. an empty body is `422 bodyEmpty` (createComment's own refusal).
 *
 * MODERATION as on `POST /app/posts`: a person's comment goes through the
 * group's (approval mode holds and flags it, the word list flags it), exactly
 * as on the web; the app's OWN comment, by its bot, is not moderated: an
 * installed app is the group's configuration, trusted like its posts.
 *
 * IDEMPOTENT ON `externalId`, under its own key namespace `comment:<id>` in
 * `app_posts`, so a comment and a post with the same `externalId` stay apart.
 * The key is looked up first, so an outbox retry after the thread was hidden
 * or the consent revoked still hears about the comment that exists. Its URL is
 * read AS THE APP (its bot), not as the author the retry names: the key is the
 * app's, and an answer that depended on what that person can see would tell
 * the app about them.
 */

export const CreateAppCommentSchema = z.object({
  author: AppAuthorSchema,
  body: z.string().max(20_000),
  externalId: z.string().trim().min(1).max(200).optional(),
});

export type CreateAppCommentInput = z.infer<typeof CreateAppCommentSchema>;

/** The root post's page, anchored at the comment: the form the web and the notifications use. */
function commentUrl(groupId: number, rootId: number, commentId: number): string {
  return `${postUrl(groupId, rootId)}#kommentar-${commentId}`;
}

export async function createAppComment(
  app: ConnectedAppRow,
  parentId: number,
  input: CreateAppCommentInput,
): Promise<{ id: number; url: string; created: boolean }> {
  const m = t(messages);
  const author = appAuthor(app, input.author);
  const authorId = author.id as number;
  const key = input.externalId != null ? `comment:${input.externalId}` : null;

  const outcome = await withData(author, async (ctx) => {
    if (key != null) {
      await connectedAppsRepo.lockAppKey(ctx, app.id, key);
      const existing = await connectedAppsRepo.findAppPost(ctx, app.id, key);
      // A repeat: answered after this transaction, from the id alone.
      if (existing != null) return existing;
    }

    const asPerson = input.author.type === "user";
    if (asPerson) await requireAppConsent(ctx, app, authorId);

    const parent = await contentRepo.findPostForWrite(ctx, parentId);
    if (!parent || parent.deletedAt || !(await connectedAppsRepo.isInstalled(ctx, app.id, parent.groupId))) {
      throw new Problem("notFound");
    }
    if (parent.containerType !== "group") throw new Problem("notFound");

    await requireReadableThread(ctx, parent, await viewerForPost(ctx, parent, authorId));
    if (asPerson) await requireAppMember(ctx, parent.groupId);

    // `extractPolls`, the parser composePost detects with, on the raw body; answered as
    // `POST /app/posts` answers it (createComment's own refusal is a 422).
    if (extractPolls(input.body).polls.length > 0) {
      throw new Problem("badRequest", {
        message: m.bodyPollRefused,
        fields: [{ path: "body", code: "badRequest", message: m.bodyPollRefused }],
      });
    }

    const comment = await createComment(ctx, {
      parentId: parent.id,
      authorId,
      bodyMarkdown: input.body,
      attachments: [],
      // Never anonymous: the app writes as a named person or as itself.
      isAnonymous: false,
      // No composer, so no link preview the author could have closed.
      dismissedLinkPreviewUrl: null,
      viaAppId: app.id,
      // The app's own comment is the group's configuration speaking; a person's is moderated.
      moderate: asPerson,
    });
    if (key != null) await connectedAppsRepo.insertAppPost(ctx, { appId: app.id, externalId: key, postId: comment.id });
    return { id: comment.id, url: commentUrl(comment.groupId, comment.rootId, comment.id), created: true };
  });
  if (typeof outcome !== "number") return outcome;

  // The earlier comment's place, read as the app: the same answer whichever author the retry names.
  const place = await withData({ id: app.botUserId, isStaff: false }, (ctx) =>
    connectedAppsRepo.commentPlace(ctx, outcome),
  );
  if (!place) throw new Problem("notFound");
  return { id: outcome, url: commentUrl(place.groupId, place.rootId, outcome), created: false };
}

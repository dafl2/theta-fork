import type { DataContext } from "../../data/context.ts";
import { contentRepo, eventOrganizersRepo, eventsRepo, notificationsRepo, reactionsRepo } from "../../data/index.ts";
import type { NotificationRow, PreferencesPatch } from "../../data/notifications.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import notificationMessages from "../../messages/notifications.ts";
import type {
  NotificationMuteOptions,
  UpdateNotificationMuteOptionsBodySchema,
} from "../../schemas/notifications.ts";
import { applyMentionLabels, mentionLabelsFor } from "../content/mention-text.ts";
import { excerpt, NOTIFICATION_EXCERPT_LENGTH } from "../content/excerpt.ts";
import type { z } from "zod";
import { DEFAULT_PREFERENCES, type PreferenceValues } from "./policy.ts";
import { linkedEventIds } from "./serialize.ts";
import { muteCategoryFor } from "./types.ts";

/**
 * "VIS MIG MINDRE SOM DETTE" — OSO-1640. The four things one notification can
 * be quieted by, decided here once for both clients: its kind account-wide,
 * its post, its event and its group. Each is offered only where it applies
 * and the viewer could set it elsewhere: the post and the event while they
 * can see it (the rule `PUT /posts/{id}/mute` and `PUT /events/{id}/mute`
 * apply), the group while they are an active member (the rule of the
 * group's own override), and never the moderation kind.
 */

type Body = z.infer<typeof UpdateNotificationMuteOptionsBodySchema>;

interface Resolved {
  options: NotificationMuteOptions;
  /** The capitalised column stem for the category: `Reactions` → `pushReactions`. */
  stem: string | null;
}

/** The viewer's own notification, or 404, as `GET /notifications/{id}` answers. */
async function ownNotification(ctx: DataContext, id: number): Promise<NotificationRow> {
  const [row] = await notificationsRepo.notificationsByIds(ctx, [id]);
  if (!row) throw new Problem("notFound");
  return row;
}

async function resolve(ctx: DataContext, row: NotificationRow): Promise<Resolved> {
  const viewer = ctx.viewer.id!;
  const key = muteCategoryFor(row.notificationType);
  const stem = key == null ? null : key[0]!.toUpperCase() + key.slice(1);

  const prefs: PreferenceValues = (await notificationsRepo.findPreferences(ctx)) ?? DEFAULT_PREFERENCES;
  const pref = (column: string) => (prefs as unknown as Record<string, boolean>)[column]!;
  const category =
    key == null
      ? null
      : {
          key,
          push: pref(`push${stem}`),
          inApp: key === "messages" ? null : pref(`inApp${stem}`),
          email: pref(`email${stem}`),
        };

  // The thread's root: a reaction to a comment offers the whole post.
  const rootId = row.rootPostId;
  const root = rootId == null ? null : await reactionsRepo.findVisiblePost(ctx, rootId);
  let post: NotificationMuteOptions["post"] = null;
  if (root && root.parentId == null) {
    const body = (await contentRepo.findPostForWrite(ctx, root.id))?.bodyRaw ?? "";
    const text = excerpt(body, NOTIFICATION_EXCERPT_LENGTH);
    const labels = await mentionLabelsFor([text], { byIds: (ids) => contentRepo.lookupUserIds(ctx, ids) });
    const muted = (await notificationsRepo.postMuteKeys(ctx, [root.id])).has(`${root.id}:${viewer}`);
    post = { id: root.id, excerpt: text === "" ? null : applyMentionLabels(text, labels), muted };
  }

  // The event the row links to, exactly as `Notification.eventId` says.
  const eventId = (await linkedEventIds(ctx, [row])).get(row.id);
  const eventRow = eventId == null ? null : await eventsRepo.findEventForDiscussionPage(ctx, eventId);
  const event = eventRow
    ? {
        id: eventRow.id,
        title: eventRow.title,
        muted: (await eventOrganizersRepo.eventMuteKeys(ctx, [eventRow.id])).has(`${eventRow.id}:${viewer}`),
      }
    : null;

  let group: NotificationMuteOptions["group"] = null;
  if (row.groupId != null && (await notificationsRepo.isActiveMember(ctx, row.groupId))) {
    const summary = (await notificationsRepo.visibleGroupSummariesByIds(ctx, [row.groupId])).get(row.groupId);
    if (summary) {
      const override = await notificationsRepo.findGroupOverride(ctx, row.groupId);
      group = { id: summary.id, name: summary.name, muted: override?.muted ?? false };
    }
  }

  return { options: { category, post, event, group }, stem };
}

export async function readMuteOptions(ctx: DataContext, id: number): Promise<NotificationMuteOptions> {
  return (await resolve(ctx, await ownNotification(ctx, id))).options;
}

/**
 * Applies any subset, each where the viewer would set it elsewhere: the
 * category on their preferences, the post and the event on their mutes, the
 * group's "Lydløs" alone on its override (its other choices kept, the row
 * made if there is none). In the caller's transaction, so all or nothing.
 */
export async function updateMuteOptions(
  ctx: DataContext,
  id: number,
  body: Body,
): Promise<NotificationMuteOptions> {
  const row = await ownNotification(ctx, id);
  const { options, stem } = await resolve(ctx, row);

  const unavailable = (["post", "event", "group"] as const).filter(
    (k) => body[k] !== undefined && options[k] == null,
  ) as string[];
  if (body.category !== undefined) {
    if (options.category == null) unavailable.push("category");
    else if (body.category.inApp !== undefined && options.category.inApp == null) unavailable.push("category.inApp");
  }
  if (unavailable.length > 0) {
    const message = t(notificationMessages).muteOptionUnavailable;
    throw new Problem("validationFailed", {
      message,
      fields: unavailable.map((path) => ({ path, code: "validationFailed" as const, message })),
    });
  }

  if (body.category && stem) {
    const patch: Record<string, boolean> = {};
    if (body.category.push !== undefined) patch[`push${stem}`] = body.category.push;
    if (body.category.inApp !== undefined) patch[`inApp${stem}`] = body.category.inApp;
    if (body.category.email !== undefined) patch[`email${stem}`] = body.category.email;
    if (Object.keys(patch).length > 0) await notificationsRepo.upsertPreferences(ctx, patch as PreferencesPatch);
  }
  if (body.post !== undefined) await notificationsRepo.setPostMuted(ctx, options.post!.id, body.post);
  if (body.event !== undefined) await eventOrganizersRepo.setEventMuted(ctx, options.event!.id, body.event);
  if (body.group !== undefined) {
    const groupId = options.group!.id;
    const left = await notificationsRepo.upsertGroupOverride(ctx, groupId, { muted: body.group });
    // Unmuted with nothing else chosen, the row says only "inherit": gone, so
    // the settings page does not list the group as one with its own rules.
    if (left && !left.muted) {
      const { groupId: _id, groupName: _name, muted: _muted, ...rest } = left;
      if (Object.values(rest).every((v) => v == null)) await notificationsRepo.deleteGroupOverride(ctx, groupId);
    }
  }

  return (await resolve(ctx, row)).options;
}

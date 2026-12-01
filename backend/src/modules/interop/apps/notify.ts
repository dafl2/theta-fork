import { z } from "zod";
import { connectedAppsRepo, withData } from "../../../data/index.ts";
import type { ConnectedAppRow } from "../../../data/interop.ts";
import { notify } from "../../notifications/service.ts";
import { NOTIFICATION_TYPES } from "../../notifications/types.ts";
import { userIdForSub } from "../oidc/account.ts";

/**
 * `POST /api/v1/app/notifications` — A CONNECTED APP RINGS SOMEBODY'S BELL
 * (contracts §4). Type `appNotification`: the app's own sentence (≤ 200),
 * the app's name and logo in front of it, and a link that is either an
 * absolute URL (into the app) or a path on Theta.
 *
 * Recipients are Theta subs, and an app reaches ITS OWN people only: somebody
 * with a live consent to the app, or an active member of a group the app is
 * installed in. Anybody else — and a sub with no live account behind it
 * (never issued, deleted, a bot) — is skipped without complaint, and
 * `delivered` counts the people whose bell (or push) actually got it: the ordinary
 * delivery rules still apply (a muted group stays muted; "Aktivitet" switched
 * off silences it). It is never mailed.
 *
 * `postId` ties the notification to a post the app's account can see in a
 * group the app is installed in; any other id is ignored rather than refused,
 * so a retry from the app's outbox never fails on it.
 */

export const NOTIFICATION_TEXT_MAX = 200;

/** A Theta path ("/grupper/…", never "//host") or an absolute https URL. */
export function isNotificationHref(value: string): boolean {
  if (value.startsWith("/")) return !value.startsWith("//") && !value.startsWith("/\\");
  try {
    return new URL(value).protocol === "https:";
  } catch {
    return false;
  }
}

export const AppNotificationSchema = z.object({
  recipients: z.array(z.string().min(1).max(64)).min(1).max(1000),
  text: z.string().trim().min(1).max(NOTIFICATION_TEXT_MAX),
  href: z
    .string()
    .max(2000)
    .refine(isNotificationHref, "Skal være en absolut https-adresse eller en sti på Theta."),
  postId: z.union([z.string().regex(/^[0-9]{1,19}$/), z.number().int().positive()]).optional(),
});

export type AppNotificationInput = z.infer<typeof AppNotificationSchema>;

export async function notifyFromApp(
  app: ConnectedAppRow,
  input: AppNotificationInput,
): Promise<{ delivered: number }> {
  const ids = [
    ...new Set(input.recipients.map(userIdForSub).filter((id): id is number => id != null)),
  ];
  if (ids.length === 0) return { delivered: 0 };

  // As the app's account: it may see the posts in its groups, and it is the
  // notification's actor. Without one the notification has no actor.
  const viewer = { id: app.botUserId, isStaff: false };
  return withData(viewer, async (ctx) => {
    const people = await connectedAppsRepo.notifiableUsers(ctx, app.id, ids);

    let post: { postId: number; groupId: number } | null = null;
    if (input.postId !== undefined && app.botUserId != null) {
      const postId = Number(input.postId);
      const groupId = await connectedAppsRepo.postGroupId(ctx, postId);
      if (groupId != null && (await connectedAppsRepo.isInstalled(ctx, app.id, groupId))) {
        post = { postId, groupId };
      }
    }

    let delivered = 0;
    for (const userId of ids) {
      if (!people.has(userId)) continue;
      const row = await notify(ctx, {
        userId,
        notificationType: NOTIFICATION_TYPES.appNotification,
        actorId: app.botUserId,
        groupId: post?.groupId ?? null,
        rootPostId: post?.postId ?? null,
        postId: post?.postId ?? null,
        // Never mailed: see `appNotification` in notifications/types.ts.
        pushOnly: true,
        data: {
          app_name: app.name,
          app_logo_url: app.logoUrl,
          text: input.text,
          href: input.href,
        },
      });
      if (row) delivered += 1;
    }
    return { delivered };
  });
}

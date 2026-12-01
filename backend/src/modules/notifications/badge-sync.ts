import type { DataContext } from "../../data/context.ts";
import { dmsRepo, notificationsRepo } from "../../data/index.ts";
import { reportError } from "../../sentry.ts";
import { sendExpoBadge, sendExpoTraySync, type TraySync } from "./expo.ts";
import { enqueue, QUEUES } from "./queue.ts";
import { BELL_TYPE_IDS } from "./types.ts";

/**
 * THE APP ICON FOLLOWS A READ MADE ELSEWHERE (OSO-1442).
 *
 * A push carries the unread total at the moment it was sent; nothing told the
 * phone when that total later went down on the web or another device, so the
 * icon kept its number until the app was opened. Now every write that moves a
 * member's badge (a notification or conversation read, unread or muted)
 * enqueues one badge-only push to their iPhones with the total as it is then.
 *
 * DEBOUNCED PER USER: reading a page of notifications is many writes, and
 * pg-boss keeps them to at most two jobs per window, each started after the
 * window, so the last write is always covered. The job reads the count
 * itself, so a late run sends the newest number, never a stale one.
 *
 * ANDROID GETS THE SHADE INSTEAD (OSO-1443): its icon follows the
 * notifications left in the shade, so the same job tells an Android build
 * which of them are read (`traySyncFor`), and the app takes them out. Only a
 * build that registered `tray-sync` (1.0.8 on): an older one hands every
 * message to Expo, and a badge-only one drew there as an empty notification.
 */

const BADGE_SYNC_DEBOUNCE_SECONDS = 5;

/** What a build registers when its own FCM service clears the shade (modules/theta-notify, OSO-1443). */
export const TRAY_SYNC_CAPABILITY = "tray-sync";
const TRAY_SYNC_WINDOW = 100;
const TRAY_SYNC_CONVERSATIONS = 50;

/**
 * THE OS BADGE, the number every push carries (`jobs.ts#pushDeliveryFor`)
 * and this file's badge-only push.
 *
 * IT COUNTS WHAT THE BELL CAN CLEAR. Unscoped, this counted `directMessage`
 * (1016) as well — rows `GET /notifications` can never show — so the number
 * on the app icon could not be brought to zero from the notifications
 * screen. `GET /me`'s badge is scoped the same way and `POST
 * /notifications/read {all: true}` clears the same set; all three have to
 * agree or the badge is a number about nothing. It is a count of BELL ROWS,
 * collapsed exactly as the list collapses them (OSO-586) — `GET /me`'s
 * number, from the same function.
 *
 * PLUS THE UNREAD CONVERSATIONS (OSO-895): the app and the web put
 * notifications + `unreadConversationCount` on the icon, so a push carrying
 * the bell alone flipped the number on every open. `unreadSummary` reads
 * `ctx.viewer`, so it gets the member as viewer; the system transaction is
 * unfiltered and the query names that user itself.
 */
export async function unreadBadgeFor(ctx: DataContext, userId: number): Promise<number> {
  const bell = await notificationsRepo.unreadNotificationCount(ctx, userId, { types: BELL_TYPE_IDS });
  const dm = await dmsRepo.unreadSummary({ ...ctx, viewer: { id: userId, isStaff: false } });
  return bell + dm.conversations;
}

/**
 * Called after the write has committed. Never fails the request: a badge
 * that waits for the next push is not worth a 500 on a read.
 */
export async function syncBadge(userId: number): Promise<void> {
  try {
    await enqueue(
      QUEUES.badgeSync,
      { userId },
      { singletonKey: `badge-${userId}`, debounceSeconds: BADGE_SYNC_DEBOUNCE_SECONDS, retryLimit: 1 },
    );
  } catch (error) {
    reportError(error, { where: "badge-sync-enqueue" });
  }
}

export async function runBadgeSyncJob(
  data: { userId: number },
): Promise<{ sent: number; pruned: number; skipped?: "no-devices" }> {
  const userId = Number(data.userId);
  const prepared = await notificationsRepo.withSystemData(async (ctx) => {
    const { expo } = await notificationsRepo.pushTargetsForJob(ctx, userId);
    const iphones = expo.filter((t) => t.platform === "ios").map((t) => t.expoToken);
    const androids = expo.filter((t) => t.capabilities.includes(TRAY_SYNC_CAPABILITY)).map((t) => t.expoToken);
    if (iphones.length === 0 && androids.length === 0) return null;
    return {
      iphones,
      androids,
      badge: iphones.length > 0 ? await unreadBadgeFor(ctx, userId) : 0,
      traySync: androids.length > 0 ? await traySyncFor(ctx, userId) : null,
    };
  });
  if (!prepared) return { sent: 0, pruned: 0, skipped: "no-devices" };

  const outcomes = [
    ...(await sendExpoBadge(prepared.iphones, prepared.badge)),
    ...(prepared.traySync ? await sendExpoTraySync(prepared.androids, prepared.traySync) : []),
  ];
  const gone = outcomes.filter((o) => o.unregistered);
  if (gone.length > 0) {
    await notificationsRepo.withSystemData(async (ctx) => {
      for (const o of gone) await notificationsRepo.deleteExpoPushSubscriptionForJob(ctx, o.expoToken);
    });
  }
  return { sent: outcomes.filter((o) => o.ok).length, pruned: gone.length };
}

/**
 * THE SHADE'S HALF (OSO-1443). The pushes in an Android shade are the
 * newest ones, so the latest rows' read ids say which of them are done, and
 * a conversation's go once it is not unread. Bounded so the message stays
 * well inside FCM's 4 KB: fifteen-digit ids, at most 150 of them.
 *
 * `asOf` IS WHEN THIS WAS READ, taken before the reads: the message travels
 * at normal priority and Doze can hold it past a newer DM push, so the phone
 * leaves alone whatever was drawn after it (TraySync.kt).
 */
async function traySyncFor(ctx: DataContext, userId: number): Promise<TraySync> {
  const asOf = Date.now();
  return {
    v: 1,
    asOf,
    readNotificationIds: await notificationsRepo.readAmongLatestPushed(ctx, userId, TRAY_SYNC_WINDOW),
    unreadConversationIds: await dmsRepo.unreadConversationIds(
      { ...ctx, viewer: { id: userId, isStaff: false } },
      TRAY_SYNC_CONVERSATIONS,
    ),
  };
}

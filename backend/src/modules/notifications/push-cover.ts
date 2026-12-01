import { config } from "../../config.ts";
import type { DataContext } from "../../data/context.ts";
import type { NotificationRow } from "../../data/notifications.ts";
import { notificationsRepo } from "../../data/index.ts";
import { appUrl } from "../mail/templates.ts";
import { mediaUrlV1Variant } from "../media/sign-url.ts";
import { isPublicTier } from "../media/tier.ts";
import { COVER_VARIANT } from "../media/variants.ts";
import { coverKind, type PushMedia } from "./activity-push.ts";

/**
 * THE COVER A PUSH SHOWS (OSO-1028, `coverKind`): the event's, else its
 * group's — the `cover` rendition, absolute, signed unless the upload is
 * public tier.
 *
 * ONE LOOKUP PER GROUP OR EVENT, NOT PER RECIPIENT. The push job runs once per
 * person, so a post in a 5,000-member group would ask the same question 5,000
 * times. The answer — `null` included — is kept per (group, event) for five
 * minutes, and never longer than half the signature's window, so a signed URL
 * handed out from here always has at least half a window left.
 */

interface Entry {
  image: PushMedia["image"] | null;
  expiresAt: number;
}

const covers = new Map<string, Entry>();
/** Bounded: a burst across many groups cannot grow it without limit. */
const MAX_ENTRIES = 1_000;
const TTL_SECONDS = 300;

function ttlMs(): number {
  return Math.min(TTL_SECONDS, Math.floor(config().MEDIA_SIGNED_WINDOW_SECONDS / 2)) * 1000;
}

export async function pushCover(
  ctx: DataContext,
  notification: Pick<NotificationRow, "notificationType" | "groupId" | "data">,
  now: number = Date.now(),
): Promise<PushMedia["image"] | null> {
  const kind = coverKind(notification.notificationType);
  if (!kind) return null;
  const eventId =
    kind === "event" && typeof notification.data.event_id === "number" ? notification.data.event_id : null;
  const key = `${notification.groupId ?? ""}:${eventId ?? ""}`;

  const hit = covers.get(key);
  if (hit && hit.expiresAt > now) return hit.image;

  const ids = await notificationsRepo.pushCoversForJob(ctx, { groupId: notification.groupId, eventId });
  const found =
    ids.event != null
      ? { kind: "event" as const, id: ids.event }
      : ids.group != null
        ? { kind: "group" as const, id: ids.group }
        : null;
  const image = found && {
    kind: found.kind,
    url: appUrl(mediaUrlV1Variant(found.id, COVER_VARIANT, await isPublicTier(ctx, found.id))),
  };

  // Insertion-order eviction, as `modules/media/cache.ts` does.
  covers.delete(key);
  if (covers.size >= MAX_ENTRIES) {
    const oldest = covers.keys().next();
    if (!oldest.done) covers.delete(oldest.value);
  }
  covers.set(key, { image, expiresAt: now + ttlMs() });
  return image;
}

/** Test helper. */
export function forgetPushCovers(): void {
  covers.clear();
}

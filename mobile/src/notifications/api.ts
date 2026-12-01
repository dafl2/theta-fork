import type { components } from "@theta/api-client";

import type { Call } from "../post/api";
import type { Notification, NotificationId } from "./rows";

type S = components["schemas"];

/** The Notifikationer calls, spread into `createApi` (src/dm/api.ts) like the post calls. */
export function notificationCalls(call: Call) {
  return {
    /** `unreadOnly`: Ulæste (OSO-1280), filtered by the server so it pages. */
    notifications: (q: { unreadOnly?: "true"; cursor?: string; ifChanged?: string } = {}) =>
      call<Notification[] | null>({ method: "GET", path: "/notifications", query: q }),
    /** One of yours, never collapsed: what a decision page (`/afgoerelser/{id}`) is built from. */
    notification: (id: number) => call<Notification>({ method: "GET", path: `/notifications/${id}` }),
    /** `{ids}`, `{postId}`, `{eventId}` or `{all: true}` — the one bulk operation; answers per-id `results`, never a 404 for a stale id. */
    markNotificationsRead: (body: S["MarkNotificationsReadBodyInput"]) =>
      call<S["MarkNotificationsReadResult"]>({ method: "POST", path: "/notifications/read", body }),
    markNotificationsUnread: (ids: NotificationId[]) =>
      call<S["MarkNotificationsUnreadResult"]>({ method: "POST", path: "/notifications/unread", body: { ids } }),
    /** A collapsed row goes by its `groupedIds` (OSO-822). */
    deleteNotifications: (ids: NotificationId[]) =>
      call<S["DeleteNotificationsResult"]>({ method: "POST", path: "/notifications/delete", body: { ids } }),
    /** "Vis mig mindre som dette" (OSO-1640): what this row could be quieted by, as it stands now. */
    muteOptions: (id: NotificationId) => call<S["NotificationMuteOptions"]>({ method: "GET", path: `/notifications/${id}/mute-options` }),
    /** Only the keys that changed; the answer is the options as they now stand. */
    updateMuteOptions: (id: NotificationId, body: S["UpdateNotificationMuteOptionsInput"]) =>
      call<S["NotificationMuteOptions"]>({ method: "PATCH", path: `/notifications/${id}/mute-options`, body }),
  };
}

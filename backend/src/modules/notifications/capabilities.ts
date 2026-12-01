/**
 * CAPABILITIES — D11, computed from the predicates the routes enforce
 *
 * "Every representation carries `can`, from the SAME predicate the route
 * enforces." These four functions are that predicate, called by the serializer
 * AND by the handler, so `can.x === false` and a refusal cannot disagree.
 *
 * They are trivial, and being trivial is not a reason to inline them: the
 * failure D11 exists to prevent is a serializer that re-derives a rule the
 * route also states, and it starts every time by being trivial.
 */

/**
 * `POST /notifications/read`, per item.
 *
 * A COLLAPSED ROW IS READ ONLY WHEN EVERY NOTIFICATION UNDER IT IS READ —
 * `bool_and(read)` in the page query. A row that looked read while hiding an
 * unread notification is a message nobody ever sees, which is why the fold is
 * `and` and not "the newest one".
 *
 * The correspondence this promises is per ITEM, not per request: `false` means
 * these ids come back `already_read`, never `marked`. It is not a 403 — see
 * the note on `NotificationCapabilitiesSchema`.
 */
export function notificationCapabilities(row: { allRead: boolean }): {
  markRead: boolean;
  delete: boolean;
} {
  // `delete`: every row the bell lists is the viewer's own (OSO-822).
  return { markRead: !row.allRead, delete: true };
}

/**
 * `PUT /me/notification-preferences/groups/{ref}` and its DELETE, which
 * deliberately do NOT have the same rule.
 *
 * `update` is the PUT's own check: an ACTIVE member, where `pending`,
 * `invited` and `banned` are not membership. `remove` is unconditionally true
 * because the DELETE is not group-scoped at all — an override on a group that
 * has since gone secret must stay clearable, and a group guard would 404 and
 * strand it forever.
 */
export function groupOverrideCapabilities(input: { isActiveMember: boolean }): {
  update: boolean;
  remove: boolean;
} {
  return { update: input.isActiveMember, remove: true };
}

/**
 * `PATCH /me/notification-preferences`. Always true for the caller, because
 * `/me/*` addresses nobody else's settings and there is no route that does.
 *
 * Published anyway: the client renders the form's submit button from it, and a
 * capability that is always true today is the one most likely to stop being so
 * without anybody updating a client that assumed it.
 */
export function preferencesCapabilities(): { update: boolean } {
  return { update: true };
}

/**
 * `DELETE /me/push-subscriptions/{id}`. True for every row this viewer can
 * see, because the read predicate and the delete predicate are the same
 * `user_id = viewer` — which, on these two RLS-less tables (QN7), is the only
 * ownership check that exists.
 */
export function pushSubscriptionCapabilities(): { delete: boolean } {
  return { delete: true };
}

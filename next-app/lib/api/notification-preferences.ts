import type { components } from "@theta/api-client";
import { thetaApi, dataOf, unwrapV1 } from "./theta";

type Schemas = components["schemas"];

/**
 * NOTIFICATION SETTINGS, ON /api/v1 — §1.7, §1.13, D9
 *
 * THE WHOLE SCREEN IS ONE DOCUMENT. `GET /me/notification-preferences` carries
 * the twelve switches, the digest, quiet hours, the IANA `timezone` and the
 * per-group overrides EMBEDDED as a frozen array — bounded by the viewer's own
 * group count, which is why D4's every-collection-is-paged rule does not bite
 * here. The legacy pair of `{preferences, group_overrides}` is gone and so is
 * the second request the modal used to make.
 *
 * A viewer who has never saved anything gets THE DEFAULTS, not nulls: there is
 * no "unset" state for any toggle, so the settings page no longer carries its
 * own copy of the default values to fill the gap with.
 */
export type NotificationPreferences = Schemas["NotificationPreferences"];
export type GroupNotificationOverride = Schemas["GroupNotificationOverride"];
export type UpdateNotificationPreferencesInput =
  Schemas["UpdateNotificationPreferencesBodyInput"];
export type SetGroupOverrideInput = Schemas["SetGroupOverrideBodyInput"];

export function getNotificationPreferences(): Promise<NotificationPreferences> {
  return thetaApi.http
    .GET("/me/notification-preferences", {})
    .then((r) => dataOf<NotificationPreferences>(r));
}

/**
 * §1.7: absent = untouched, present = set, explicit `null` clears the two
 * quiet-hour fields. The page sends ONE field per toggle.
 *
 * The answer is the FULL document, `groupOverrides` included, so a caller
 * splices it into the cache instead of refetching — which is what turns every
 * toggle from two requests into one.
 */
export function updateNotificationPreferences(
  input: UpdateNotificationPreferencesInput,
): Promise<NotificationPreferences> {
  return thetaApi.http
    .PATCH("/me/notification-preferences", { body: input })
    .then((r) => dataOf<NotificationPreferences>(r));
}

/**
 * Set one group's override. A WHOLE-ROW UPSERT: an absent `pushOverride` /
 * `emailOverride` is CLEARED TO NULL, which is what "Lydløs" depends on — it
 * sends `{muted: true}` alone and must wipe any custom per-channel choice.
 *
 * `ref` is an id or a slug, exactly as every other group path segment (D8).
 */
export function setGroupOverride(
  ref: string | number,
  input: SetGroupOverrideInput,
): Promise<GroupNotificationOverride> {
  return thetaApi.http
    .PUT("/me/notification-preferences/groups/{ref}", {
      params: { path: { ref: String(ref) } },
      body: input,
    })
    .then((r) => dataOf<GroupNotificationOverride>(r));
}

/** "Slå alle emails fra", signed in (OSO-924). Answers the full document. */
export function turnOffAllEmails(): Promise<NotificationPreferences> {
  return thetaApi.http
    .POST("/me/notification-preferences/unsubscribe", {})
    .then((r) => dataOf<NotificationPreferences>(r));
}

/**
 * THE SIGNED LINK IN A NOTIFICATION MAIL (OSO-924). The token is the whole
 * credential and opens only the email switches of the member it names — no
 * session, so these work signed out.
 */
export type EmailPreferences = Schemas["EmailPreferences"];
export type UpdateEmailPreferencesInput = Schemas["UpdateEmailPreferencesBodyInput"];

const tokenPath = (token: string) => ({ params: { path: { token } } });

export function getEmailPreferences(token: string): Promise<EmailPreferences> {
  return thetaApi.http
    .GET("/email-preferences/{token}", tokenPath(token))
    .then((r) => dataOf<EmailPreferences>(r));
}

export function updateEmailPreferences(
  token: string,
  input: UpdateEmailPreferencesInput,
): Promise<EmailPreferences> {
  return thetaApi.http
    .PATCH("/email-preferences/{token}", { ...tokenPath(token), body: input })
    .then((r) => dataOf<EmailPreferences>(r));
}

export function unsubscribeAllEmails(token: string): Promise<EmailPreferences> {
  return thetaApi.http
    .POST("/email-preferences/{token}/unsubscribe", tokenPath(token))
    .then((r) => dataOf<EmailPreferences>(r));
}

/** Remove one. 204 and idempotent — an override that is not there is a success. */
export async function deleteGroupOverride(ref: string | number): Promise<void> {
  unwrapV1<null>(
    await thetaApi.http.DELETE("/me/notification-preferences/groups/{ref}", {
      params: { path: { ref: String(ref) } },
    }),
  );
}

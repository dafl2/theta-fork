import type { CardActionResult, ConnectedAppConsent } from "@theta/api-client";
import { dataOf, thetaApi, unwrapV1 } from "./theta";

/**
 * CONNECTED APPS (contracts §4), from the person's side: a button on an app's
 * card, and Indstillinger → Forbundne apps. Behind `THETA_INTEROP` on the
 * backend — with it off these paths are 404s, which `useConnectedApps` reads
 * as "the feature is off" and the settings page then is not offered.
 */

export function fetchConnectedApps(): Promise<ConnectedAppConsent[]> {
  return thetaApi.http.GET("/me/connected-apps", {}).then((r) => dataOf<ConnectedAppConsent[]>(r));
}

export async function revokeConnectedApp(slug: string): Promise<void> {
  unwrapV1<null>(await thetaApi.http.DELETE("/me/connected-apps/{slug}", { params: { path: { slug } } }));
}

/**
 * Press a button on an app's card. Theta asks the app (synchronously, 5 s) and
 * answers with the app's new card and its message; a refusal is a `ThetaError`
 * whose `message` is the app's own sentence.
 */
export function pressCardAction(postId: number, actionId: string): Promise<CardActionResult> {
  return thetaApi.http
    .POST("/posts/{postId}/card/actions/{actionId}", { params: { path: { postId, actionId } } })
    .then((r) => dataOf<CardActionResult>(r));
}

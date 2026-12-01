import type { FastifyRequest } from "fastify";
import { bearerToken } from "../../../auth/session.ts";
import { ANONYMOUS, interopRepo, withData } from "../../../data/index.ts";
import { Problem } from "../../../http/problems.ts";
import { t } from "../../../lib/i18n.ts";
import messages from "../../../messages/interop.ts";
import { APP_SCOPE, oidcProvider } from "./provider.ts";

/**
 * THE APP API'S CREDENTIAL — a client-credentials token (contracts §3/§4).
 *
 * An app asks `POST /oidc/token` for `grant_type=client_credentials&scope=app`
 * and sends the opaque token back as `Authorization: Bearer` on
 * `/api/v1/app/*`. Those routes call `requireAppToken(request)` and act as
 * the app from then on (T4: through the app's bot account).
 *
 * WHY THE PREFIX MATTERS. Everywhere else a Bearer token is a Theta SESSION
 * token (D6, src/auth/session.ts). The auth plugin therefore skips session
 * resolution on `APP_API_PREFIX` altogether (`isAppApiPath`), so an app
 * token is never looked up as a session there and a session token — cookie or
 * bearer — authenticates nothing there. The other direction needs no code: an
 * app token on any other route is a bearer string with no `sessions` row, so
 * the request is simply anonymous (401 where a person is required).
 */

export const APP_API_PREFIX = "/api/v1/app";

/** Is this request URL on the App API (where only app tokens count)? */
export function isAppApiPath(url: string): boolean {
  return (
    url === APP_API_PREFIX ||
    url.startsWith(`${APP_API_PREFIX}/`) ||
    url.startsWith(`${APP_API_PREFIX}?`)
  );
}

export interface AppPrincipal {
  /** `connected_apps.id`. */
  appId: number;
}

function refused(): Problem {
  return new Problem("unauthenticated", { message: t(messages).appTokenInvalid });
}

/**
 * The app this request is authenticated as, or a 401 `unauthenticated`.
 *
 * Accepts only a live client-credentials token carrying the `app` scope whose
 * client is still a registered, ENABLED connected app. A person's access token
 * from the code flow (an `AccessToken`, not a `ClientCredentials`) is refused,
 * and so is anything expired, revoked or unknown. A disabled app's token is
 * refused exactly like an unregistered client's, and works again once the app
 * is enabled (the token itself was never touched).
 */
export async function requireAppToken(request: FastifyRequest): Promise<AppPrincipal> {
  const value = bearerToken(request);
  if (!value) throw refused();
  const token = await oidcProvider().ClientCredentials.find(value);
  if (!token || !token.clientId || !String(token.scope ?? "").split(" ").includes(APP_SCOPE)) {
    throw refused();
  }
  const clientId = token.clientId;
  const app = await withData(ANONYMOUS, (ctx) => interopRepo.findConnectedAppByClientId(ctx, clientId));
  if (!app || app.disabledAt != null) throw refused();
  return { appId: app.id };
}

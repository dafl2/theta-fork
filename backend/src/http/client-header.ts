import type { FastifyInstance, FastifyRequest } from "fastify";
import { bearerToken } from "../auth/session.ts";
import { config } from "../config.ts";
import { Problem } from "./problems.ts";
import { t } from "../lib/i18n.ts";
import httpMessages from "../messages/http.ts";

/**
 * CSRF on /api/v1 — no token, a required header and an Origin check (D6).
 *
 * `/theta/*` used to keep a double-submit cookie (`src/auth/csrf.ts`), because
 * `next-app/lib/discourse.ts` fetched that token, cached it, sent it as
 * `X-CSRF-Token` and retried once on the literal string "BAD CSRF". D6 deleted
 * all of that machinery — the token cache, `fetchCsrfToken`, the in-flight
 * promise dedupe, the retry arm — and Step 4 deleted the surface and the token
 * endpoint with it. THIS IS NOW THE SERVICE'S ONLY CSRF DEFENCE: `installAuth`
 * applies `verifyClientHeader` on the root for anything outside `/api/v1`, and
 * `installClientHeaderGuard` applies it inside that scope.
 *
 * What replaces it, and why it is sound.
 * A cookie-authenticated mutation must carry `X-Theta-Client: name/version`.
 * A cross-site HTML form — the only thing that can make a browser send our
 * cookie without our JavaScript — CANNOT set a custom header; there is no
 * form attribute for it. A cross-site `fetch()` that sets one triggers a CORS
 * preflight, and this service answers no cross-origin preflight with
 * credentials (CORS is off unless `CORS_ORIGINS` names an origin, and the
 * production configuration is same-origin through the Next proxy).
 *
 * `Origin` is checked as the second layer, when the browser sends one: same
 * origin as the request, or an explicitly allow-listed one. A request with NO
 * `Origin` is not refused, deliberately — `curl`, the Expo binary and
 * server-side callers send none, and the header check above is what stands
 * between them and a browser-driven forgery. Refusing an absent Origin would
 * break every non-browser client to stop an attack a browser cannot mount
 * without also sending the header.
 *
 * §1.6 also exempts BEARER requests, because a cross-site request cannot carry
 * an `Authorization` header for the same reason it cannot carry
 * `X-Theta-Client`. `POST /api/v1/sessions` now issues those tokens, so the
 * exemption is live — and it is sound only because of a rule stated in
 * `src/auth/session.ts`: a request carrying `Authorization: Bearer` is NEVER
 * authenticated by its cookie. Without that precedence the exemption would be
 * a way to drop the header requirement while still riding the cookie, which is
 * exactly the forgery this guard exists to stop.
 *
 * WHAT IS *NOT* EXEMPT, and the temptation is real: the routes that have no
 * session yet. `POST /sessions`, `POST /registrations` and
 * `POST /password-resets` are the ones somebody will argue cannot need CSRF
 * protection "because there is nothing to protect". They need it most:
 *   - login CSRF is a real attack — a cross-site form that signs the victim's
 *     browser into the ATTACKER's account, after which everything the victim
 *     writes lands in an account the attacker reads;
 *   - a cross-site form posting to `/password-resets` or `/registrations` is a
 *     mail flood aimed at a third party's inbox from every visitor's browser.
 * Neither needs a session to work, and the header is what a cross-site form
 * cannot produce. So they carry the guard like every other mutation.
 */

const CLIENT_HEADER = "x-theta-client";
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);
const ONE_CLICK_UNSUBSCRIBE = "/api/v1/email-preferences/:token/unsubscribe";
const TUS_ROUTES = "/api/v1/uploads/tus";

export function installClientHeaderGuard(scope: FastifyInstance): void {
  scope.addHook("onRequest", async (request) => {
    /**
     * RFC 8058's one-click unsubscribe (OSO-924) comes from a mail provider,
     * which cannot send the header. It reads no session — the token in its
     * path is the credential — so there is no cookie for a forgery to ride.
     */
    if (request.method === "POST" && request.routeOptions.url === ONE_CLICK_UNSUBSCRIBE) return;
    /**
     * Our TUS endpoint (OSO-1450) is spoken by a TUS client — tus-js-client in
     * the browser, a bare `fetch` and expo-file-system's upload task in the app
     * — that sends only the ticket's headers. It reads no session either: the
     * signed `X-Theta-Upload-Token` is the credential, and a cross-site form
     * can no more produce that header than this one.
     */
    if (request.routeOptions.url?.startsWith(TUS_ROUTES)) return;
    verifyClientHeader(request);
  });
}

export function verifyClientHeader(request: FastifyRequest): void {
  if (SAFE_METHODS.has(request.method)) return;

  // §1.6 / D6: a bearer request is exempt. See the header for why that is safe
  // and for the precedence rule in src/auth/session.ts it depends on.
  if (bearerToken(request) !== null) return;

  const raw = request.headers[CLIENT_HEADER];
  const client = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  if (client.length === 0) {
    throw new Problem("clientHeaderRequired", {
      message: t(httpMessages).clientHeaderMissing,
    });
  }

  const origin = request.headers.origin;
  if (typeof origin === "string" && origin !== "" && origin !== "null") {
    if (!originAllowed(origin, request)) {
      throw new Problem("clientHeaderRequired", {
        message: t(httpMessages).unknownOrigin,
      });
    }
  }
}

function originAllowed(origin: string, request: FastifyRequest): boolean {
  const allowed = config().corsOrigins;
  if (allowed.includes(origin)) return true;

  // Same-origin is the production shape: the browser talks to Next.js, which
  // proxies /api/v1 server-side, so `Origin` and `Host` agree.
  let host: string;
  try {
    host = new URL(origin).host;
  } catch {
    return false;
  }
  return host === request.headers.host;
}

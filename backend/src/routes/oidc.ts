import type { FastifyBaseLogger, FastifyInstance } from "fastify";
import type Provider from "oidc-provider";
import { installProblemHandler } from "../http/problems.ts";
import {
  abortInteraction,
  confirmInteraction,
  enterInteraction,
  interactionApp,
  interactionDetails,
} from "../modules/interop/oidc/interactions.ts";
import { OIDC_MOUNT, oidcProvider, serveOidc } from "../modules/interop/oidc/provider.ts";

/**
 * Theta as an OIDC provider, under `/oidc` (contracts §3). Registered by
 * src/server.ts only when `THETA_INTEROP` is on; with it off every path here
 * is a plain 404.
 *
 * Two kinds of route share the prefix:
 *
 *  - The interaction routes (`/oidc/interaction/:uid…`) are ours: Theta's
 *    session decides them (src/modules/interop/oidc/interactions.ts). They
 *    are registered as ordinary routes, and the router prefers them over the
 *    wildcard below.
 *  - Everything else is oidc-provider's own (discovery, authorize, token,
 *    userinfo, JWKS, logout), handed over raw. That scope removes the body
 *    parsers so the provider can read the body itself — it refuses one parsed
 *    upstream — and the parser override reaches nothing outside it.
 *
 * Root routes, outside `/api/v1`, so the OpenAPI transform hides them, like
 * `/health` and the Bunny webhook.
 */
export async function oidcRoutes(app: FastifyInstance): Promise<void> {
  // Built now rather than on the first request, so a missing signing key or a
  // bad configuration stops the boot instead of the first person's sign-in.
  logProviderErrors(oidcProvider(), app.log);

  /**
   * NO /oidc PAGE MAY BE FRAMED — clickjacking. The provider's own pages
   * (logout confirmation, errors) and the interaction routes the consent page
   * `/forbind/[uid]` drives are where a person signs in to an app; framed
   * under another site, a click meant for that site could land on them.
   * (The consent page itself is Next's, which sends the same two headers:
   * next-app/next.config.ts.) On the RAW response, because the provider's
   * routes hijack the reply and Fastify's own headers would never be sent;
   * Node merges them into whatever either side writes. This plugin is
   * encapsulated, so the hook reaches only the routes registered below.
   */
  app.addHook("onRequest", async (_request, reply) => {
    reply.raw.setHeader("Content-Security-Policy", "frame-ancestors 'none'");
    reply.raw.setHeader("X-Frame-Options", "DENY");
  });

  await app.register(async (scope) => {
    scope.removeAllContentTypeParsers();
    scope.addContentTypeParser("*", (_request, _payload, done) => done(null));
    scope.all(OIDC_MOUNT, serveOidc);
    scope.all(`${OIDC_MOUNT}/*`, serveOidc);
  });

  await app.register(
    async (scope) => {
      // The /api/v1 error shape (`{ error: { code, message } }`, 401 for no
      // session) — the consent page reads these like any other API answer.
      installProblemHandler(scope);
      scope.get("/:uid", enterInteraction);
      scope.get("/:uid/app", interactionApp);
      scope.get("/:uid/details", interactionDetails);
      scope.post("/:uid/confirm", confirmInteraction);
      scope.post("/:uid/abort", abortInteraction);
    },
    { prefix: `${OIDC_MOUNT}/interaction` },
  );
}

/**
 * oidc-provider answers its own failures — a 500 page, an `invalid_grant` to
 * the app — and says nothing to anybody else unless asked. Its `server_error`
 * (a bug or an outage behind a request) and `grant.error` (a failed token
 * request) events go to Theta's log, so a broken sign-in into an app is not
 * only visible to the app. Once per provider: the provider outlives a
 * `buildServer()` in the tests.
 */
const logged = new WeakSet<Provider>();

function logProviderErrors(provider: Provider, log: FastifyBaseLogger): void {
  if (logged.has(provider)) return;
  logged.add(provider);
  provider.on("server_error", (ctx, err) => {
    log.error({ err, path: ctx.path, method: ctx.method }, "oidc server_error");
  });
  provider.on("grant.error", (ctx, err) => {
    log.warn(
      { err: { name: err.name, message: err.message }, client: ctx.oidc?.client?.clientId },
      "oidc grant.error",
    );
  });
}

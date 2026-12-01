import { generateKeyPairSync, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname } from "node:path";
import type { FastifyReply, FastifyRequest } from "fastify";
import Provider, {
  interactionPolicy,
  type Configuration,
  type JWK,
  type KoaContextWithOIDC,
} from "oidc-provider";
import { config, type Config } from "../../../config.ts";
import { purposeKey, ringKeyIds } from "../../../crypto/keys.ts";
import { ANONYMOUS, interopRepo, oidcRepo, withData } from "../../../data/index.ts";
import { appUrl } from "../../mail/templates.ts";
import { verifyClientSecret } from "../secrets.ts";
import { findAccount, subForUser, viewerForSub } from "./account.ts";
import { oidcAdapter } from "./adapter.ts";
import { errorPage, loggedOutPage, logoutPage } from "./pages.ts";

/**
 * ============================================================================
 * THETA AS AN OIDC PROVIDER — contracts §3
 * ============================================================================
 *
 * `oidc-provider` (a Koa app) mounted under `/oidc` (src/routes/oidc.ts),
 * reached through Next's `/oidc/:path*` rewrite. Connected apps
 * (`connected_apps`) are its clients; people sign in with their Theta session
 * (authorization code + PKCE) and apps call the App API with client-credentials
 * tokens (`app-token.ts`). Decisions, each explained where it is made:
 *
 *  - The issuer is `FRONTEND_URL/oidc`, and every URL the provider prints is
 *    built on it, whatever the request's Host says (`pinIssuerOrigin`).
 *  - Theta's `_t` session IS the login. The provider keeps its own session
 *    cookie for SSO bookkeeping, but a check below forces a fresh "login"
 *    interaction the moment the two disagree — a different Theta account
 *    signed in on the same browser, or a Theta logout.
 *  - Consent is remembered per (user, app) in `connected_app_consents`, not
 *    in the provider's session (`loadExistingGrant`).
 *  - Client secrets are checked against the stored verifier
 *    (`useStoredSecretVerifier`); the RS256 signing key lives in
 *    `THETA_OIDC_JWKS_FILE` (`loadOrCreateJwks`); the cookie keys are derived
 *    from the key ring (`cookieKeys`).
 */

export const OIDC_MOUNT = "/oidc";

/**
 * The scope that lets an app write posts in the person's name (the App API's
 * `author.type = "user"`). It releases no claim: it is an ability, not data,
 * and `createAppPost` checks the stored consent for it (apps/posts.ts).
 */
export const GROUPS_SCOPE = "groups";
export const FEED_SCOPE = "feed";
export const POSTS_SCOPE = "posts";
/** The OIDC scopes a person can grant, in the order the consent page lists them. */
export const PERSON_SCOPES = ["openid", "profile", "email", "verifications", GROUPS_SCOPE, FEED_SCOPE, POSTS_SCOPE] as const;
/** The scope of a client-credentials token: "this is the app itself" (the App API). */
export const APP_SCOPE = "app";

/** Is this route pattern one of oidc-provider's own (the wildcard mount in src/routes/oidc.ts)? */
export function isOidcProviderRoute(route: string | undefined): boolean {
  return route === OIDC_MOUNT || route === `${OIDC_MOUNT}/*`;
}

export function issuerUrl(): string {
  return appUrl(OIDC_MOUNT);
}

// --- Keys --------------------------------------------------------------------

/**
 * THE SIGNING KEY, generated once and kept. Read from `path`; when the file
 * does not exist an RS256 key is generated and written there (0600, parent
 * directories created), and every later boot reads that key. Created with
 * `wx`, so two processes booting at once cannot both write: the loser reads
 * the winner's file.
 *
 * A file rather than a table: the key must exist before the first request
 * the provider answers, and must be the same in every backend process —
 * which a file on the host (or a secret mounted into a container) is with no
 * migration and no bootstrap ordering. Rotation: add a second key to the
 * file's `keys` (the first signs, all verify), restart, and remove the old
 * one after the longest token TTL has passed.
 */
export function loadOrCreateJwks(path: string): { keys: JWK[] } {
  try {
    return JSON.parse(readFileSync(path, "utf8")) as { keys: JWK[] };
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code !== "ENOENT") throw err;
  }
  const jwks = { keys: [generateSigningKey()] };
  mkdirSync(dirname(path), { recursive: true });
  try {
    writeFileSync(path, JSON.stringify(jwks), { mode: 0o600, flag: "wx" });
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "EEXIST") {
      return JSON.parse(readFileSync(path, "utf8")) as { keys: JWK[] };
    }
    throw err;
  }
  return jwks;
}

function generateSigningKey(): JWK {
  const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
  return { ...(privateKey.export({ format: "jwk" }) as JWK), kid: randomUUID(), alg: "RS256", use: "sig" };
}

function signingKeys(cfg: Config): { keys: JWK[] } {
  if (cfg.THETA_OIDC_JWKS_FILE) return loadOrCreateJwks(cfg.THETA_OIDC_JWKS_FILE);
  if (cfg.isProduction) {
    throw new Error(
      "THETA_INTEROP is on but THETA_OIDC_JWKS_FILE is not set: ID tokens would not survive a restart",
    );
  }
  return { keys: [generateSigningKey()] };
}

/**
 * Keygrip keys for oidc-provider's cookies, one per key-ring id, the active
 * one first: Keygrip signs with the first and accepts all, so a ring rotation
 * rotates these too without signing anybody's half-finished login out.
 */
function cookieKeys(): string[] {
  return ringKeyIds().map((kid) => purposeKey("oidc-cookie", kid).toString("base64url"));
}

// --- The Theta session is the login ------------------------------------------

/**
 * Who the request's `_t` session belongs to, as a `sub`, for the policy check
 * below. Set by `serveOidc` on the raw request before oidc-provider sees it —
 * the provider only ever has the Node request, not Fastify's.
 */
const thetaSessions = new WeakMap<IncomingMessage, string | null>();

const thetaSessionCheck = new interactionPolicy.Check(
  "theta_session_changed",
  "the Theta session has ended or belongs to another account",
  (ctx) => {
    const accountId = ctx.oidc.session?.accountId;
    // No provider session at all is the built-in `no_session` check's case.
    if (!accountId || ctx.oidc.result?.login) return interactionPolicy.Check.NO_NEED_TO_PROMPT;
    return thetaSessions.get(ctx.req) === accountId
      ? interactionPolicy.Check.NO_NEED_TO_PROMPT
      : interactionPolicy.Check.REQUEST_PROMPT;
  },
);

function policy() {
  const base = interactionPolicy.base();
  base.get("login")!.checks.add(thetaSessionCheck);
  return base;
}

// --- Consent remembered per (user, app) ---------------------------------------

/**
 * The person's standing consent, as a grant the provider can use. Replaces
 * oidc-provider's default, which keeps grants in ITS session only — gone with
 * a cookie, and blind to a consent the person revoked in Theta.
 *
 * A grant just made by the consent interaction (`result.consent.grantId`) is
 * used as it is. Otherwise a live `connected_app_consents` row becomes a fresh
 * grant of exactly its scopes; if the request asks for more, the provider's
 * own consent checks see them missing and open the consent page. No row (or
 * a revoked one) is no grant: the consent page again.
 */
async function loadExistingGrant(ctx: KoaContextWithOIDC) {
  const { oidc } = ctx;
  const made = oidc.result?.consent?.grantId;
  if (made) return oidc.provider.Grant.find(made);

  const accountId = oidc.account?.accountId;
  const clientId = oidc.client?.clientId;
  const viewer = accountId ? viewerForSub(accountId) : null;
  if (!accountId || !clientId || !viewer) return undefined;

  const app = await withData(ANONYMOUS, (c) => interopRepo.findConnectedAppByClientId(c, clientId));
  if (!app) return undefined;
  const consent = await withData(viewer, (c) => oidcRepo.findActiveConsent(c, viewer.id!, app.id));
  if (!consent || consent.scopes.length === 0) return undefined;

  const grant = new oidc.provider.Grant({ accountId, clientId });
  grant.addOIDCScope(consent.scopes.join(" "));
  await grant.save();
  return grant;
}

// --- Client secrets against the stored verifier -------------------------------

/**
 * oidc-provider compares a presented secret with the `client_secret` in the
 * client's metadata, which for us is a placeholder (adapter.ts says why).
 * Replace the comparison, on THIS provider's Client class only, with T1's
 * verifier check against `connected_apps.client_secret_hash`.
 * lib/shared/client_auth.js awaits it, so it may query.
 */
function useStoredSecretVerifier(provider: Provider): void {
  Object.defineProperty(provider.Client.prototype, "compareClientSecret", {
    configurable: true,
    writable: true,
    value: async function compareClientSecret(this: { clientId: string }, actual: string) {
      const app = await withData(ANONYMOUS, (c) =>
        interopRepo.findConnectedAppByClientId(c, this.clientId),
      );
      // The adapter already hides a disabled app; refusing here too keeps
      // the check from depending on how a Client was resolved.
      return app !== null && app.disabledAt == null && verifyClientSecret(app, actual);
    },
  });
}

// --- The provider --------------------------------------------------------------

function configuration(cfg: Config): Configuration {
  const cookie = { httpOnly: true, sameSite: "lax" as const, secure: cfg.cookieSecure };
  return {
    adapter: oidcAdapter,
    findAccount,
    jwks: signingKeys(cfg),
    cookies: { keys: cookieKeys(), long: cookie, short: cookie },

    responseTypes: ["code"],
    pkce: { required: () => true },
    scopes: [...PERSON_SCOPES, APP_SCOPE],
    claims: {
      openid: ["sub"],
      profile: ["name", "picture"],
      email: ["email", "email_verified"],
      verifications: ["verifications"],
      groups: ["groups"],
    },
    // The ID token keeps the standard claims (sub, nonce, …); what the scopes
    // release — name, e-mail, and another provider's claims about the person
    // (`verifications`) — is served by userinfo only, so it is not copied
    // into a token the app stores and sends back as `id_token_hint`.
    conformIdTokenClaims: true,
    // The secret travels in the Authorization header, never in a form body
    // or a URL a log could keep. Both of a connected app's flows (code and
    // client credentials) authenticate this way.
    clientAuthMethods: ["client_secret_basic"],
    clientDefaults: {
      grant_types: ["authorization_code", "client_credentials"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_basic",
      id_token_signed_response_alg: "RS256",
    },
    // The apps are servers; no browser calls the token endpoint cross-origin.
    clientBasedCORS: () => false,

    interactions: {
      url: (_ctx, interaction) => `${OIDC_MOUNT}/interaction/${interaction.uid}`,
      policy: policy(),
    },
    loadExistingGrant,

    features: {
      devInteractions: { enabled: false },
      clientCredentials: { enabled: true },
      userinfo: { enabled: true },
      revocation: { enabled: true },
      rpInitiatedLogout: {
        enabled: true,
        logoutSource: async (ctx, form) => {
          ctx.type = "html";
          ctx.body = logoutPage(form, ctx.oidc.client?.clientName);
        },
        postLogoutSuccessSource: async (ctx) => {
          ctx.type = "html";
          ctx.body = loggedOutPage(ctx.oidc.client?.clientName);
        },
      },
    },

    ttl: {
      AccessToken: 3600,
      ClientCredentials: 3600,
      AuthorizationCode: 120,
      IdToken: 3600,
      Interaction: 3600,
      Session: 14 * 24 * 3600,
      Grant: 14 * 24 * 3600,
    },

    async renderError(ctx, out) {
      ctx.type = "html";
      ctx.body = errorPage(String(out.error), out.error_description as string | undefined);
    },
  };
}

function createOidcProvider(cfg: Config): Provider {
  const provider = new Provider(issuerUrl(), configuration(cfg));
  // Behind Caddy and Next; `serveOidc` pins the forwarded headers it reads.
  provider.proxy = true;
  useStoredSecretVerifier(provider);
  return provider;
}

/**
 * The provider, built once per parsed config — so a test that changes the
 * environment and calls `resetConfig()` gets a provider for the new one, as
 * the derived keys in src/crypto/keys.ts do.
 */
const providers = new WeakMap<
  Config,
  { provider: Provider; handle: (req: IncomingMessage, res: ServerResponse) => unknown }
>();

function built(): { provider: Provider; handle: (req: IncomingMessage, res: ServerResponse) => unknown } {
  const cfg = config();
  let entry = providers.get(cfg);
  if (!entry) {
    const provider = createOidcProvider(cfg);
    entry = { provider, handle: provider.callback() };
    providers.set(cfg, entry);
  }
  return entry;
}

export function oidcProvider(): Provider {
  return built().provider;
}

// --- Mounting ---------------------------------------------------------------------

/**
 * EVERY URL THE PROVIDER PRINTS IS THE ISSUER'S. With `proxy = true` Koa builds
 * absolute URLs from `X-Forwarded-Host`/`-Proto`. Behind Caddy and Next those
 * are right today (Next forwards the browser's Host as `x-forwarded-host`,
 * Caddy sets the proto), but the issuer is known — it is configuration — so
 * the provider is not left to infer it from headers a hop could get wrong or
 * a caller could write: they are overwritten with the issuer's own origin.
 */
export function pinIssuerOrigin(raw: IncomingMessage): void {
  const issuer = new URL(issuerUrl());
  raw.headers["x-forwarded-host"] = issuer.host;
  raw.headers["x-forwarded-proto"] = issuer.protocol.replace(/:$/, "");
}

/**
 * Hand one request to oidc-provider. The route scope (src/routes/oidc.ts)
 * leaves the body unread, because the provider parses its own.
 */
export function serveOidc(request: FastifyRequest, reply: FastifyReply): void {
  const { handle } = built();
  const raw = request.raw as IncomingMessage & { originalUrl?: string };
  thetaSessions.set(raw, request.authUser ? subForUser(request.authUser.id) : null);
  pinIssuerOrigin(raw);
  const url = raw.url ?? "/";
  // oidc-provider derives its mount path from originalUrl minus url.
  raw.originalUrl = url;
  raw.url = url.slice(OIDC_MOUNT.length) || "/";
  reply.hijack();
  void handle(raw, reply.raw);
}

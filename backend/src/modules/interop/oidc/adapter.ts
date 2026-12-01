import { randomBytes } from "node:crypto";
import type { Adapter, AdapterPayload } from "oidc-provider";
import { ANONYMOUS, interopRepo, oidcRepo, withData, type DataContext } from "../../../data/index.ts";
import type { ConnectedAppRow } from "../../../data/interop.ts";

/**
 * oidc-provider's storage: one `oidc_payloads` row per model instance
 * (sessions, interactions, codes, tokens, grants), and — for the `Client`
 * model — the `connected_apps` registry, read-only.
 *
 * Every call is its own short ANONYMOUS transaction: `oidc_payloads` has no
 * RLS (src/data/oidc.ts says why) and `connected_apps` is world-readable.
 */

/**
 * THE CLIENT SECRET oidc-provider is handed, which is NOT the app's secret.
 *
 * oidc-provider refuses a `client_secret_basic` client without a non-empty
 * `client_secret` in its metadata, and compares a presented secret against
 * it. Theta stores only a verifier (`connected_apps.client_secret_hash`), so
 * the metadata carries this per-process random placeholder and
 * `Client.prototype.compareClientSecret` is replaced to check the verifier
 * instead (provider.ts, `useStoredSecretVerifier`). The placeholder is never
 * sent anywhere and matches nothing: the replaced comparison never reads it.
 * HS256 ID tokens and encrypted responses — the other things a client secret
 * keys — are not offered.
 */
export const CLIENT_SECRET_PLACEHOLDER = `unused-${randomBytes(32).toString("base64url")}`;

/** Every connected app gets both flows (contracts §3); there is no per-app column. */
export function clientMetadata(app: ConnectedAppRow): AdapterPayload {
  return {
    client_id: app.clientId,
    client_secret: CLIENT_SECRET_PLACEHOLDER,
    client_name: app.name,
    ...(app.logoUrl ? { logo_uri: app.logoUrl } : {}),
    redirect_uris: app.redirectUris,
    post_logout_redirect_uris: app.postLogoutRedirectUris,
    grant_types: ["authorization_code", "client_credentials"],
    response_types: ["code"],
    token_endpoint_auth_method: "client_secret_basic",
    id_token_signed_response_alg: "RS256",
    scope: "openid profile email verifications groups feed posts app",
  };
}

function clientAdapter(): Adapter {
  const readOnly = async () => {
    throw new Error("connected apps are written by tools/interop-admin.ts, not by oidc-provider");
  };
  return {
    /**
     * A DISABLED app (`interop-admin disable app`) is an unknown client.
     * oidc-provider asks this adapter on every request that names a client —
     * authorize, client authentication at the token endpoint, and userinfo,
     * which resolves the access token's client (lib/shared/access_token.js
     * `loadAccessTokenClient`) — and only caches the Client it builds by a
     * hash of the metadata returned here. So switching an app off takes effect
     * on the next request: `invalid_client`, and its people's access tokens
     * stop working at userinfo (`invalid_token`). Nothing is deleted, so
     * `enable` brings every live token and grant back.
     */
    async find(clientId) {
      const app = await withData(ANONYMOUS, (ctx) =>
        interopRepo.findConnectedAppByClientId(ctx, clientId),
      );
      return app && app.disabledAt == null ? clientMetadata(app) : undefined;
    },
    upsert: readOnly,
    destroy: readOnly,
    consume: readOnly,
    findByUid: async () => undefined,
    findByUserCode: async () => undefined,
    revokeByGrantId: async () => undefined,
  };
}

function payloadAdapter(type: string): Adapter {
  const unpack = (row: oidcRepo.OidcPayloadRow | null): AdapterPayload | undefined => {
    if (!row) return undefined;
    const payload = row.payload as AdapterPayload;
    return row.consumedAt
      ? { ...payload, consumed: Math.floor(row.consumedAt.getTime() / 1000) }
      : payload;
  };
  const run = <T>(fn: (ctx: DataContext) => Promise<T>) =>
    withData(ANONYMOUS, fn);

  return {
    async upsert(id, payload, expiresIn) {
      await run((ctx) =>
        oidcRepo.upsertOidcPayload(ctx, {
          type,
          id,
          payload: payload as Record<string, unknown>,
          grantId: payload.grantId ?? null,
          userCode: payload.userCode ?? null,
          uid: payload.uid ?? null,
          expiresAt: expiresIn ? new Date(Date.now() + expiresIn * 1000) : null,
        }),
      );
    },
    find: async (id) => unpack(await run((ctx) => oidcRepo.findOidcPayload(ctx, type, id))),
    findByUid: async (uid) =>
      unpack(await run((ctx) => oidcRepo.findOidcPayloadByUid(ctx, type, uid))),
    findByUserCode: async (userCode) =>
      unpack(await run((ctx) => oidcRepo.findOidcPayloadByUserCode(ctx, type, userCode))),
    consume: (id) => run((ctx) => oidcRepo.consumeOidcPayload(ctx, type, id)),
    destroy: (id) => run((ctx) => oidcRepo.destroyOidcPayload(ctx, type, id)),
    revokeByGrantId: (grantId) => run((ctx) => oidcRepo.revokeOidcPayloadsByGrantId(ctx, type, grantId)),
  };
}

/** oidc-provider's `adapter` option: a factory called once per model name. */
export function oidcAdapter(name: string): Adapter {
  return name === "Client" ? clientAdapter() : payloadAdapter(name);
}

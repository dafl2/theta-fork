import type { JsonWebKey } from "node:crypto";
import { createLocalJWKSet, jwtVerify, type JSONWebKeySet } from "jose";

/**
 * RS256 ID-TOKEN VERIFICATION AGAINST A JWKS
 *
 * Used by `POST /api/v1/me/identity-verification` and by nothing else. The
 * verification itself is `jose` — the signature check, the base64url decoding,
 * the algorithm allow-list and the registered-claim checks all live in the
 * library now. What used to be here (`createVerify("RSA-SHA256")`, hand-rolled
 * `Buffer.from(part, "base64url")` segment decoding, and a `selectKey` that
 * walked the JWKS itself) is DELETED, not wrapped: this is a national identity
 * assertion, and "careful, spec-read code" is not the same thing as code with
 * years of adversarial exposure.
 *
 * WHAT IS VERIFIED, AND WHERE EACH ONE NOW LIVES
 *
 *  1. `alg` MUST BE RS256, taken from OUR list and never from the token.
 *     Trusting the header's `alg` is the classic JWT break: `alg: "none"`
 *     accepts an unsigned token, and `alg: "HS256"` invites the verifier to
 *     use the PUBLIC key as an HMAC secret — which the attacker also has.
 *     THIS IS THE `algorithms: ["RS256"]` OPTION BELOW, AND IT IS NOT THE
 *     DEFAULT. `jose` restricts nothing unless you hand it a list
 *     (`prepareVerify` in `lib/jws_verify.js` only builds the allow-list when
 *     `options.algorithms` is present), so omitting it is precisely the bug
 *     this paragraph is about. `test/auth-mitid.test.ts` pins it with a PS256
 *     token signed by the very same RSA key against a JWKS entry that carries
 *     no `alg` of its own — the one shape where nothing else in the stack
 *     would catch it.
 *  2. The SIGNATURE, against the JWKS key whose `kid` the header names —
 *     `createLocalJWKSet`. Its selection rule matches what `selectKey` did:
 *     filter to the algorithm's key type, honour `use`/`key_ops`, match `kid`
 *     when the header carries one, and accept a `kid`-less header only when
 *     exactly one key remains (a multi-key set with an unmatched `kid` is a
 *     refusal, never a "try them all"). It is stricter in two ways we keep: a
 *     JWKS entry that names its own `alg` must agree with the header, and an
 *     RSA modulus under 2048 bits is refused outright.
 *  3. `iss` — exactly `https://<domain>`, the `issuer` option. A valid token
 *     from another issuer is still somebody else's token.
 *  4. `aud` — must contain our client id, the `audience` option; `jose`
 *     accepts the string and the array form per RFC 7519, and treats a
 *     MISSING `aud` as a failure. Without this, an id token minted for ANY
 *     other Criipto client would verify here and log its bearer in as whoever
 *     they claim to be. This is the check that makes the token ours.
 *  5. `exp`, and `nbf`/`iat` when present, with 60s of clock skew. Three
 *     things `jose` does NOT give us for free and that are therefore spelled
 *     out below:
 *       * `clockTolerance` DEFAULTS TO 0 (`lib/jwt_claims_set.js`), so the 60s
 *         is passed explicitly;
 *       * `exp` is OPTIONAL to `jose` — a token with no `exp` never expires —
 *         so `requiredClaims: ["exp"]` makes it mandatory;
 *       * `iat` is only checked when `maxTokenAge` is set, which would also
 *         impose a maximum age we do not want, so the "not issued in the
 *         future" half is enforced here by hand.
 *
 * A failure is a `null` return, never an exception with a reason: the endpoint
 * answers `invalid_token` for all of them, because telling a caller WHICH
 * check failed is telling an attacker how to iterate. `jose` throws typed,
 * descriptive errors (`JWTExpired`, `JWKSNoMatchingKey`, `JOSEAlgNotAllowed`,
 * `JWSSignatureVerificationFailed`, …) and every one of them is swallowed at
 * this boundary. That collapse is a SECURITY PROPERTY, not tidiness — letting
 * those strings reach a response body or an attacker-visible log turns this
 * function into an oracle — and it is pinned by a test that asserts a bad
 * `aud`, a bad `iss`, an expired token, an unknown `kid` and a tampered
 * signature are indistinguishable to the caller.
 */

export interface JwtClaims {
  sub?: unknown;
  iss?: unknown;
  aud?: unknown;
  exp?: unknown;
  nbf?: unknown;
  iat?: unknown;
  [claim: string]: unknown;
}

const CLOCK_SKEW_S = 60;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/**
 * Verify an RS256 id token. Resolves to its claims, or to null if ANY check
 * fails — including a malformed token, a malformed JWKS, and a key `jose`
 * declines to import.
 *
 * ASYNC BECAUSE `jose` IS. It verifies through WebCrypto, whose primitives are
 * promise-returning, so there is no synchronous door into the library; the one
 * caller (`src/routes/v1/registrations.ts`) was already in an async handler.
 *
 * `jwks` is passed in rather than fetched here so the caller owns the cache and
 * the tests need no network.
 */
export async function verifyIdToken(
  token: string,
  opts: { jwks: { keys: JsonWebKey[] }; issuer: string; audience: string },
): Promise<JwtClaims | null> {
  try {
    // `JsonWebKey` (node:crypto) and `JWK` (jose) describe the same JSON
    // object; `createLocalJWKSet` validates the shape itself and throws
    // `JWKSInvalid` on anything that is not `{ keys: object[] }`.
    const keyStore = createLocalJWKSet(opts.jwks as unknown as JSONWebKeySet);

    const { payload } = await jwtVerify(token, keyStore, {
      // 1. Our algorithm, not theirs. NOT the default — see the header.
      algorithms: ["RS256"],
      // 3, 4.
      issuer: opts.issuer,
      audience: opts.audience,
      // 5. `exp` is optional to `jose`; it is not optional to us.
      requiredClaims: ["exp"],
      clockTolerance: CLOCK_SKEW_S,
    });

    // 5, continued. `jose` only looks at `iat` when `maxTokenAge` is set, and
    // that option would additionally cap how old a token may be — a different
    // policy than the one this file has. So the half we do want, "not minted
    // in the future", stays explicit.
    const now = Math.floor(Date.now() / 1000);
    if (typeof payload.iat === "number" && payload.iat - CLOCK_SKEW_S > now) {
      return null;
    }

    return payload as JwtClaims;
  } catch {
    // ONE refusal for every failure. See the header: a reason here is an
    // oracle. Nothing about which check failed leaves this function.
    return null;
  }
}

// JWKS fetching, with the plugin's one-hour cache

interface CacheEntry {
  jwks: { keys: JsonWebKey[] };
  expiresAt: number;
}

const JWKS_TTL_MS = 60 * 60 * 1000;
const cache = new Map<string, CacheEntry>();

/**
 * WHY THIS CACHE STAYED OURS RATHER THAN BECOMING `createRemoteJWKSet`.
 *
 * `jose` ships `createRemoteJWKSet`, which owns fetching, a 30s refetch
 * cooldown and `kid`-miss refetch — genuinely better handling of key rotation
 * than the TTL below. It was NOT adopted, deliberately:
 *
 *   * It gives one key-set object PER URL. A service that can be pointed at a
 *     URL still has to hold a Map of those objects keyed on the URL, so the
 *     unbounded-map problem `MAX_JWKS_ENTRIES` exists for does not go away —
 *     it moves up a level and loses its cap. Adopting it would delete the
 *     bound without deleting the reason for the bound.
 *   * Its own bounds are a per-instance freshness window, not a key-space
 *     bound: `cacheMaxAge` defaults to 600_000 ms and `cooldownDuration` to
 *     30_000 ms (`jose/dist/webapi/jwks/remote.js`). Neither caps how many
 *     distinct URLs a process can accumulate.
 *   * Nothing here is cryptography. This function is an HTTPS GET, a JSON
 *     shape check and a TTL; the mandate was to stop hand-rolling CRYPTO, and
 *     the crypto now all lives in `jose` above.
 *   * The cap-and-still-verify behaviour below is pinned by
 *     `test/api-v1-auth.test.ts` ("the JWKS cache"), which this change does
 *     not touch.
 *
 * WHAT KEYS THIS MAP CAN HOLD, since a module-level cache keyed on a string is
 * the shape that goes wrong.
 *
 * `domain` is `mitidConfig().domain`, which is `config().mitid`, which is
 * `MITID_DOMAIN` out of the process environment. It is not a path segment, a
 * query parameter or a body field, and the one call site
 * (`src/routes/v1/registrations.ts`) does not let a request choose it — it
 * also runs behind a viewer (`optionalUser()`), so this is not reachable
 * anonymously either. So the key space is ONE URL per configured
 * installation, and the map's real cardinality is one.
 *
 * IT IS CAPPED ANYWAY, and the cap is the point rather than the number: "one
 * key, because every caller passes a constant" is a property of the CALLERS,
 * and the next caller is the one that breaks it. `MAX_JWKS_ENTRIES` makes it a
 * property of this file. Overflow declines to CACHE, never to verify: a
 * request past the cap still fetches and still validates, it just pays the
 * round trip, so the cap can never turn into a sign-in outage.
 *
 * It holds NOTHING DERIVED FROM THE DATABASE — it is a copy of a third party's
 * public keys — so it is outside the truncate/`RESTART IDENTITY` rule that the
 * other module-level caches in `src/` are enumerated for. `clearJwksCache()`
 * exists for the suite, which stubs `fetchImpl`.
 */
const MAX_JWKS_ENTRIES = 8;

/**
 * Fetch and cache a JWKS. Cached for an hour, like the plugin's Redis entry
 * (`mitid_controller.rb:6`) — a per-process Map rather than Redis, because a
 * cold cache costs one HTTPS round-trip and nothing is shared between processes
 * that needs to be.
 */
export async function fetchJwks(
  domain: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ keys: JsonWebKey[] } | null> {
  const url = `https://${domain}/.well-known/jwks.json`;
  const hit = cache.get(url);
  if (hit && hit.expiresAt > Date.now()) return hit.jwks;

  try {
    const response = await fetchImpl(url, {
      headers: { accept: "application/json" },
      signal: AbortSignal.timeout(5000),
    });
    if (!response.ok) return null;
    const body: unknown = await response.json();
    if (!isRecord(body) || !Array.isArray(body.keys)) return null;

    const jwks = { keys: body.keys as JsonWebKey[] };
    if (cache.size >= MAX_JWKS_ENTRIES && !cache.has(url)) {
      for (const [key, entry] of cache) {
        if (entry.expiresAt <= Date.now()) cache.delete(key);
      }
    }
    if (cache.size < MAX_JWKS_ENTRIES || cache.has(url)) {
      cache.set(url, { jwks, expiresAt: Date.now() + JWKS_TTL_MS });
    }
    return jwks;
  } catch {
    // A network failure is not a verification failure, but the endpoint cannot
    // tell them apart safely, so both fail closed.
    return null;
  }
}

/** Test helper. */
export function clearJwksCache(): void {
  cache.clear();
}

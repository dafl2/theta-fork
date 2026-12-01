import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashPassword } from "../src/auth/password.ts";
import { requestHasNulByte } from "../src/http/nul.ts";
import { buildServer } from "../src/server.ts";
import { admin, closeFactories, createUser, type SeededUser } from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * The HTTP contract, end to end, against the real database — the boot, the
 * session cookie the frontend's middleware gates on, the CSRF handshake
 * next-app/lib/discourse.ts performs, and the ONE error shape.
 */
let app: FastifyInstance;

const PASSWORD = "hemmeligt-og-langt-123";
const LEGACY = {
  password: "correct horse battery staple",
  salt: "ba12d62c9b91a3ae37a3963a42f9b7d1",
  iterations: 600_000,
  hash: "b744f5a3ab06f06f157cc3973bd0d1c0e6be54694c564c23ce1670bc09ce9970",
};

let modern: SeededUser;
let legacy: SeededUser;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  modern = await createUser({
    passwordAlgorithm: "argon2id",
    passwordHash: await hashPassword(PASSWORD),
  });
  legacy = await createUser({
    passwordAlgorithm: "pbkdf2_sha256",
    passwordHash: LEGACY.hash,
    legacyPasswordSalt: LEGACY.salt,
    legacyPasswordIterations: LEGACY.iterations,
  });
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

/** D6's header, required on every cookie-authenticated mutation. */
const CLIENT = { "x-theta-client": "theta-test/1.0" };

/**
 * Sign in the way the frontend does. `POST /session` with a form body is gone;
 * this is `POST /api/v1/sessions`, which answers 201 and sets the same `_t`
 * cookie `next-app/middleware.ts` gates on.
 *
 * The form content-type is kept deliberately: `src/server.ts` still registers
 * an `application/x-www-form-urlencoded` parser, `POST /api/v1/sessions` still
 * accepts one, and a parser nothing exercises is a parser that quietly stops
 * working.
 */
async function login(loginId: string, password: string) {
  return app.inject({
    method: "POST",
    url: "/api/v1/sessions",
    headers: { ...CLIENT, "content-type": "application/x-www-form-urlencoded" },
    payload: new URLSearchParams({ login: loginId, password }).toString(),
  });
}

describe("boot + health", () => {
  it("answers its health endpoint with a live database", async () => {
    const res = await app.inject({ method: "GET", url: "/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: "ok", database: "ok" });
  });
});

describe("the one error shape", () => {
  /**
   * THE ROOT INSTANCE STILL HAS AN ERROR SHAPE, and it is not the v1 envelope.
   * `/api/v1` carries its own handler and its own Problem document; everything
   * outside it — `GET /health`, `GET /uploads/*` and any unknown path — falls
   * to `installErrorHandler`, which answers `{error, errors, error_code}`. A
   * migrated `<img src="/uploads/…">` that misses gets a bare 404, not a
   * Problem, and that is correct: nothing parses it.
   */
  it("answers an unknown path with error + errors + error_code", async () => {
    const res = await app.inject({ method: "GET", url: "/ikke-en-rute" });
    expect(res.statusCode).toBe(404);
    const body = res.json<{ error: string; errors: string[]; error_code: string }>();
    expect(body.error_code).toBe("not_found");
    // BOTH fields, always: different frontend pages read different ones.
    expect(typeof body.error).toBe("string");
    expect(body.errors).toEqual([body.error]);
  });

  // A 501 TEST USED TO SIT HERE. It was pointed at whichever route was still
  // in a `stubAll(...)` table — /theta/groups/by-slug/:slug, then
  // /theta/groups/:id/stats, then /theta/admin/feedbacks, then
  // .../broadcasts/targets — and no such route is left: the stub tables and
  // `_stub.ts` went with the last of them. "Unbuilt" is not a state this
  // service has any more, so there is nothing here to assert that the 404 case
  // above does not already cover.
  //
  // The 501 shape is still exercised — `test/auth-mitid.test.ts` asserts it
  // for MitID answering while unconfigured.
});

/**
 * A `%00` in a query param, a path segment or a JSON string used to reach the
 * Postgres driver, which refuses NUL inside a text value and threw AFTER the
 * handler had done its work. The result was a 500 logged as an unhandled
 * error — a log-flood button anyone on the internet could hold down, and one
 * that looks exactly like a real fault in the logs.
 *
 * Measured on this branch with the guard removed, so the numbers below are
 * observations rather than a claim:
 *
 *   GET /theta/search?q=hej%00           500   <- the driver
 *   GET /theta/groups/by-slug/noget%00   500   <- the driver
 *   GET /theta/search?q=%00              200   <- empty-query short-circuit
 *   GET /theta/groups/1/members?…%00     404   <- group check ran first
 *
 * The last two were benign only by accident of which check happened to run
 * first, which is exactly why this is a guard and not four `.refine()` calls.
 * They are asserted as 400 rather than "not 500": a 400 is the truthful answer
 * to malformed input, and the error handler does not log 4xx.
 */
describe("NUL bytes are malformed input, not a server fault", () => {
  const PCT = "%00";
  /** Written as an escape: a literal NUL in a source file is unreadable. */
  const NUL = "\u0000";

  it("rejects one in a query parameter", async () => {
    const cookie = await signIn(modern.id);
    for (const url of [
      `/api/v1/search?q=${PCT}`,
      `/api/v1/search?q=hej${PCT}`,
      `/api/v1/groups/1/members?q=hej${PCT}`,
    ]) {
      const res = await app.inject({ method: "GET", url, headers: { cookie } });
      expect(res.statusCode, url).toBe(400);
      // The same guard, rendered by the v1 handler: `bad_request` -> `badRequest`.
      expect(res.json<{ error: { code: string } }>().error.code).toBe("badRequest");
    }
  });

  it("rejects one in a path segment", async () => {
    const cookie = await signIn(modern.id);
    // D8: `{ref}` takes a slug in the same segment as an id, so the byte
    // arrives as a PATH parameter rather than as a query one.
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/groups/noget${PCT}`,
      headers: { cookie },
    });
    expect(res.statusCode).toBe(400);
  });

  it("rejects one nested inside a JSON body", async () => {
    const cookie = await signIn(modern.id);
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/groups",
      headers: {
        ...CLIENT,
        cookie,
        "idempotency-key": randomUUID(),
        "content-type": "application/json",
      },
      payload: { name: "gruppe", description: `a${NUL}b` },
    });
    expect(res.statusCode).toBe(400);
    expect(res.json<{ error: { code: string } }>().error.code).toBe("badRequest");
  });

  it("leaves an ordinary request alone", async () => {
    const cookie = await signIn(modern.id);
    const res = await app.inject({
      method: "GET",
      url: "/api/v1/search?q=hej",
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
  });

  /**
   * The URL arm of the guard used to test `request.url` — the RAW request
   * target — for a LITERAL NUL, which it can never contain: `%00` on the wire
   * is three ASCII characters and Fastify does not decode the target. The
   * branch was dead and the comment above it claimed it was what caught an
   * undeclared path segment (F-9). It works on the decoded target now, and
   * these are the two halves of that: a `%00` anywhere in the target is
   * caught, and an ordinary `%` is not mistaken for one.
   */
  it("catches a NUL in the raw target, which is percent-encoded", () => {
    expect(requestHasNulByte({ url: `/api/v1/x/${PCT}` })).toBe(true);
    expect(requestHasNulByte({ url: `/api/v1/x/${PCT}?q=1` })).toBe(true);
  });

  it("does not trip over an ordinary percent-escape", () => {
    expect(requestHasNulByte({ url: "/api/v1/groups/gr%C3%B8nne" })).toBe(false);
    // A malformed escape cannot decode to a NUL; it must not throw either.
    expect(requestHasNulByte({ url: "/theta/x/%zz" })).toBe(false);
    expect(requestHasNulByte({ url: "/api/v1/x/%" })).toBe(false);
  });
});

/**
 * CSRF: ONE STRATEGY, AND IT IS D6's
 *
 * This describe used to drive the double-submit cookie: `GET /session/csrf.json`
 * minted a `_csrf` cookie and echoed it, a mutation had to present both, and
 * the refusal carried the literal string "BAD CSRF" because
 * `next-app/lib/discourse.ts` keyed its one automatic retry on it.
 *
 * STEP 4 DELETED THE ISSUER with the rest of `/theta/*`, and `src/auth/csrf.ts`
 * with it — a double-submit check with no way to obtain the token is not a
 * guard, it is a permanent 403 on whatever root route somebody adds next. The
 * root hook in `src/auth/plugin.ts` now applies the SAME rule `/api/v1` has
 * always applied: `X-Theta-Client` plus an Origin check
 * (`src/http/client-header.ts`).
 *
 * SO THE TESTS BELOW ASSERT THE RULE, NOT THE TOKEN. They are the root-level
 * statement of it; the per-operation statements live in
 * test/api-v1-auth.test.ts.
 */
describe("CSRF, as D6 defines it", () => {
  it("rejects a mutation with no client header, on the surface it protects", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "login=x&password=y",
    });
    // 403: `clientHeaderRequired` is a refusal, not a malformed request.
    expect(res.statusCode).toBe(403);
    expect(res.json<{ error: { code: string } }>().error.code).toBe(
      "clientHeaderRequired",
    );
  });

  it("rejects a mutation whose Origin is not ours, header or not", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/sessions",
      headers: {
        ...CLIENT,
        origin: "https://angriber.example",
        "content-type": "application/x-www-form-urlencoded",
      },
      payload: "login=x&password=y",
    });
    expect(res.statusCode).toBe(403);
    expect(res.json<{ error: { code: string } }>().error.code).toBe(
      "clientHeaderRequired",
    );
  });

  it("does not require it for a read", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/me" });
    expect(res.statusCode).toBe(200);
  });

  /**
   * THE ROOT CARRIES THE SAME GUARD, which is the half that has no route to
   * demonstrate it on: `GET /health` and `GET /uploads/*` are the only routes
   * outside `/api/v1` and both are safe methods. A mutation aimed at the root
   * therefore reaches the 404 handler and never the guard — so what is
   * asserted is that the SAFE methods are not refused by it, and the guard
   * itself is unit-tested where it lives.
   */
  it("never refuses the two safe root routes", async () => {
    expect((await app.inject({ method: "GET", url: "/health" })).statusCode).toBe(200);
    expect(
      (await app.inject({ method: "GET", url: "/uploads/default/original/1X/x.png" }))
        .statusCode,
    ).toBe(404);
  });
});

describe("sign in", () => {
  it("sets the `_t` cookie the frontend middleware gates on", async () => {
    const res = await login(modern.email, PASSWORD);
    // 201: a session is a RESOURCE now (`POST /sessions`), not an action.
    expect(res.statusCode, res.body).toBe(201);

    const session = res.cookies.find((c) => c.name === "_t");
    expect(session, "next-app/middleware.ts redirects to /login without `_t`").toBeDefined();
    expect(session!.httpOnly).toBe(true);
    expect(session!.path).toBe("/");
    expect(session!.sameSite?.toLowerCase()).toBe("lax");
    // The cookie is opaque; the database stores only its hash.
    const [row] = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM sessions WHERE token_hash = ${session!.value}`;
    expect(row?.n).toBe(0);
  });

  it("identifies the session on the next request", async () => {
    const signedIn = await login(modern.email, PASSWORD);
    const session = signedIn.cookies.find((c) => c.name === "_t")!;

    const res = await app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { cookie: `_t=${session.value}` },
    });
    expect(res.statusCode).toBe(200);
    const body = res.json<{
      data: { id: number; avatar: { small: string; medium: string; large: string } };
    }>();
    expect(body.data.id).toBe(modern.id);
    /**
     * §1.11 REPLACED `avatar_template` WITH THREE CONCRETE URLS, and the
     * `{size}` placeholder ~20 frontend call sites used to substitute into is
     * gone with it. Asserted here rather than merely dropped, because "the
     * avatar is on the wire and it is renderable" is what this test was for.
     */
    expect(body.data.avatar.small).not.toContain("{size}");
    for (const url of Object.values(body.data.avatar)) {
      expect(url, url).toMatch(/^\/api\/v1\/media\//);
    }
  });

  it("answers a signed-out `GET /me` with 200 and a null document", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/me" });
    expect(res.statusCode).toBe(200);
    expect(res.json<{ data: unknown }>().data).toBeNull();
  });

  it("rejects a wrong password with the one error shape", async () => {
    const res = await login(modern.email, "forkert");
    // 401, not 403: D7 and §1.6 make "we do not know who you are" a 401.
    expect(res.statusCode).toBe(401);
    const body = res.json<{ error: { code: string; message: string } }>();
    expect(body.error.code).toBe("invalidCredentials");
    // The login page renders the message verbatim.
    expect(body.error.message).toBeTruthy();
  });

  it("gives the same answer for an unknown account", async () => {
    const unknown = await login("ingen-saadan@example.test", "forkert");
    const wrong = await login(modern.email, "forkert");
    // No account-enumeration oracle. `meta.requestId` is per-request by design
    // (§1.1) and is the only thing that legitimately differs.
    const strip = (b: string) => b.replace(/"requestId":"[^"]*"/, '"requestId":"*"');
    expect(unknown.statusCode).toBe(wrong.statusCode);
    expect(strip(unknown.body)).toBe(strip(wrong.body));
  });

  it("logs a legacy PBKDF2 account in and rehashes it to argon2id", async () => {
    const before = await admin<{ algorithm: string }[]>`
      SELECT password_algorithm AS algorithm FROM users WHERE id = ${legacy.id}`;
    expect(before[0]?.algorithm).toBe("pbkdf2_sha256");

    const res = await login(legacy.email, LEGACY.password);
    expect(res.statusCode, res.body).toBe(201);
    expect(res.cookies.find((c) => c.name === "_t")).toBeDefined();

    const after = await admin<{
      algorithm: string;
      hash: string;
      salt: string | null;
      iterations: number | null;
    }[]>`
      SELECT password_algorithm AS algorithm, password_hash AS hash,
             legacy_password_salt AS salt,
             legacy_password_iterations AS iterations
      FROM users WHERE id = ${legacy.id}`;

    expect(after[0]?.algorithm).toBe("argon2id");
    expect(after[0]?.hash.startsWith("$argon2id$")).toBe(true);
    // The legacy columns are gone, so the old path can never run again.
    expect(after[0]?.salt).toBeNull();
    expect(after[0]?.iterations).toBeNull();

    // ...and the account still logs in, now on the new hash.
    const again = await login(legacy.email, LEGACY.password);
    expect(again.statusCode).toBe(201);
  });

  /**
   * `DELETE /session/:username` addressed the sign-out BY HANDLE, which
   * O-21/O-22 remove from the wire; `DELETE /api/v1/sessions/current` says what
   * it means and cannot be aimed at somebody else by construction.
   */
  it("signs out and revokes the session", async () => {
    const signedIn = await login(modern.email, PASSWORD);
    const session = signedIn.cookies.find((c) => c.name === "_t")!;

    const out = await app.inject({
      method: "DELETE",
      url: "/api/v1/sessions/current",
      headers: { ...CLIENT, cookie: `_t=${session.value}` },
    });
    expect(out.statusCode).toBe(204);

    // `GET /session/current.json` is `GET /me`, and it answers 200 with a null
    // document for a viewer who is not signed in (§1.6).
    const after = await app.inject({
      method: "GET",
      url: "/api/v1/me",
      headers: { cookie: `_t=${session.value}` },
    });
    expect(after.statusCode).toBe(200);
    expect(after.json<{ data: unknown }>().data).toBeNull();
  });
});

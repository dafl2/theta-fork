import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ZodError } from "zod";
import { reportError } from "../sentry.ts";
import { t } from "../lib/i18n.ts";
import errorMessages from "../messages/errors.ts";
import { Problem, type ProblemCode } from "./problems.ts";

/**
 * The one error shape.
 *
 * Every failure this service produces — validation, permission, not-found,
 * conflict, crash — is a non-2xx status with this body and nothing else:
 *
 *     {
 *       "error":      "Human-readable message",     // always present
 *       "errors":     ["Human-readable message"],   // always present
 *       "error_code": "invalid_credentials"         // always present, stable
 *     }
 *
 * Both `error` and `errors`, because live call sites read two different fields
 * of the same failure:
 *
 *   - `next-app/app/login/page.tsx:37`            reads `data.error`
 *   - `next-app/app/u/activate-account/…:29`      reads `data.error`
 *   - `next-app/app/login/forgot-password/…:26`   reads `data.errors.join(". ")`
 *   - `next-app/app/u/password-reset/…:46`        reads `data.errors.join(". ")`
 *   - `next-app/app/login/opret-konto/…:81`       reads `data.errors.join(". ")`
 *   - `next-app/lib/api/uploads.ts:47`            reads `data.errors`
 *
 * `error` is `errors.join(" ")`. Emitting both means the frontend keeps
 * working with zero changes today, and `error_code` is what it will switch to
 * once the deletions in CONVENTIONS.md happen.
 *
 * Registered divergence Q13: the old API answered auth failures with HTTP 200
 * in three mutually inconsistent shapes — `200 + {error}` (login),
 * `200 + {errors:[]}` (password reset) and `200 + {success:false}`
 * (activation). Status codes here are truthful.
 * `next-app/lib/api/session.ts#submit` exists only to paper over that and is
 * the first thing to delete.
 *
 * Status codes:
 *   400 bad_request        malformed input that is not a field-level failure
 *   401 —                  NOT USED. See `notSignedIn` below.
 *   403 not_signed_in      no session on a route that needs one
 *   403 forbidden          signed in, not permitted
 *   403 bad_csrf           CSRF token missing or wrong (see the note below)
 *   404 not_found          absent — or present and invisible to this viewer
 *   409 conflict           uniqueness / state conflict
 *   422 unprocessable      zod validation failure; `errors` is per-field
 *   429 rate_limited
 *   500 internal_error
 *   501 not_implemented    a route stub nobody has filled in yet
 *
 * TWO STATUS CODES ARE LOAD-BEARING AND MUST NOT BE "CORRECTED":
 *
 *  1. Not-signed-in is 403, not 401.
 *     `next-app/app/invitationer/[token]/page.tsx` (:58 and :76) treats a 403
 *     from accept/decline as "signed out" and redirects to /login, and
 *     `lib/api/session.ts#fetchCurrentUser` mapped 403/404 to "no user" before
 *     it was deleted. A 401 would break the first and is explicitly un-retried
 *     by `useCurrentUser`. `error_code` distinguishes `not_signed_in` from
 *     `forbidden` for anyone who wants it.
 *
 *  2. A CSRF failure must say "BAD CSRF" in its body.
 *     `next-app/lib/discourse.ts` (:106-115) re-fetches the token and retries
 *     the request exactly once when a 403/400 response body contains that
 *     literal string. Keep the message.
 *
 * NOT-FOUND AND FORBIDDEN ARE THE SAME ANSWER for anything inside a group the
 * viewer cannot see: a 403 that differs from a 404 tells a stranger that a
 * secret group exists. Repository reads return nothing rather than raising, so
 * routes naturally produce `notFound()`; do not "improve" that into a 403.
 */

export type ErrorCode =
  | "bad_request"
  | "not_signed_in"
  | "invalid_credentials"
  | "forbidden"
  | "bad_csrf"
  | "not_found"
  | "conflict"
  | "unprocessable"
  | "rate_limited"
  | "internal_error"
  | "bad_gateway"
  | "not_implemented";

export interface ErrorBody {
  error: string;
  errors: string[];
  error_code: ErrorCode;
}

export class ApiError extends Error {
  readonly statusCode: number;
  readonly code: ErrorCode;
  readonly messages: string[];

  constructor(statusCode: number, code: ErrorCode, messages: string[]) {
    const list = messages.length > 0 ? messages : [t(errorMessages).generic];
    super(list.join(" "));
    this.name = "ApiError";
    this.statusCode = statusCode;
    this.code = code;
    this.messages = list;
  }

  toBody(): ErrorBody {
    return {
      error: this.messages.join(" "),
      errors: this.messages,
      error_code: this.code,
    };
  }
}

/** The fallback is a KEY, read when the error is built: in the request's locale. */
const make =
  (status: number, code: ErrorCode, fallback: keyof (typeof errorMessages)["da"]) =>
  (...messages: string[]) =>
    new ApiError(status, code, messages.length ? messages : [t(errorMessages)[fallback]]);

export const badRequest = make(400, "bad_request", "badRequest");
/** No session at all. 403 on purpose — see the note above. */
export const notSignedIn = make(
  403,
  "not_signed_in",
  "notSignedIn",
);
/**
 * Wrong email/password. 403 rather than 401 for the same reason as
 * `notSignedIn` — one status for "you are not authenticated", discriminated by
 * `error_code`. The login form only reads the message.
 */
export const invalidCredentials = make(
  403,
  "invalid_credentials",
  "invalidCredentials",
);
/** Signed in, but not allowed. */
export const forbidden = make(
  403,
  "forbidden",
  "forbidden",
);
/**
 * NO LONGER THROWN DIRECTLY. It was the double-submit refusal from
 * `src/auth/csrf.ts`, which Step 4 deleted with the surface that issued the
 * token; the code survives because `clientHeaderRequired` — D6's refusal, and
 * the one the service throws now — maps ONTO it in `PROBLEM_TO_LEGACY` below,
 * so `bad_csrf` is still what a legacy-shaped body says.
 *
 * The literal "BAD CSRF" was what `next-app/lib/discourse.ts` keyed its one
 * automatic retry on. That file is gone too, so the string is no longer a
 * contract with a client — but changing it changes a published `error_code`'s
 * message for no reason, so it stays as it is.
 */
export const badCsrf = make(403, "bad_csrf", "badCsrf");
export const notFound = make(404, "not_found", "notFound");
export const conflict = make(409, "conflict", "conflict");
export const unprocessable = make(422, "unprocessable", "unprocessable");
export const rateLimited = make(
  429,
  "rate_limited",
  "rateLimited",
);
/**
 * An upstream we depend on failed or answered rubbish — Linear, syv.ai, the
 * mail transport. 502 rather than 500 on purpose: the request was fine and
 * retrying may well work, which is a different instruction to the caller than
 * "this service is broken".
 */
export const badGateway = make(
  502,
  "bad_gateway",
  "badGateway",
);
export const notImplemented = make(
  501,
  "not_implemented",
  "notImplemented",
);

/**
 * SQLSTATE 42501 — a policy refusal is a permission answer, not a crash.
 *
 * Postgres raises `42501 insufficient_privilege` in two shapes this service
 * produces on purpose:
 *
 *   - `new row violates row-level security policy for table "x"` — a WITH
 *     CHECK arm refusing a write;
 *   - an explicit `RAISE ... USING ERRCODE = '42501'` from
 *     `app_assert_group_admin()` / `app_assert_platform_admin()`, whose own
 *     comment in drizzle/0005 reads "the route maps it to 403; it never
 *     reaches the client as a 500".
 *
 * Nothing mapped it, so it did. The live legacy massepost write raised the
 * first shape for a site admin who administers no group and the caller got an
 * unhandled 500 for what was, in every sense, a refusal (see
 * `assertBroadcastable` in src/routes/discovery.ts).
 *
 * 403 and not 404, because a read denied by RLS returns ZERO ROWS and never
 * raises. Every 42501 therefore comes from a WRITE, or from an assertion inside
 * a function a route already decided to call — so the route has ALREADY
 * resolved the target and answered "may this caller know it exists" with its
 * own 404. Mapping to 403 there discloses nothing the handler had not, and it
 * is not an enumeration oracle for the same reason: a caller who cannot get
 * past the route's 404 never reaches a statement that can raise.
 *
 * THE BODY IS THE ORDINARY REFUSAL. The Postgres message names the table and
 * frequently the policy; that text is never forwarded. The error is logged with
 * its stack instead, at error level, because reaching here at all means a route
 * gate and a database policy disagree — a bug in one of them, and the log line
 * is the only thing that will ever say so.
 */
export function isPolicyRefusal(error: unknown): boolean {
  // Walk the `cause` chain: the driver error is never the one thrown. Drizzle
  // wraps every failure in a `DrizzleQueryError` whose own `code` is undefined
  // and whose `cause` is the `postgres` `PostgresError` carrying the SQLSTATE —
  // and whose `message` is "Failed query: <the whole statement>", a second
  // reason nothing here forwards a driver message. Checking only the top level
  // is a check that never fires; verified against a real refusal.
  for (let e: unknown = error, depth = 0; e != null && depth < 5; depth += 1) {
    if (typeof e !== "object") return false;
    if ((e as { code?: unknown }).code === "42501") return true;
    e = (e as { cause?: unknown }).cause;
  }
  return false;
}

/**
 * A `Problem` arriving on the legacy surface.
 *
 * `src/http/problems.ts` is the /api/v1 vocabulary and this file is the
 * `/theta/*` one; the bridge between them was one-directional on purpose:
 * shared plumbing throws `ApiError`, and `toProblem()` translates it for the
 * new surface. That stopped being the whole truth when shared AUTH code started
 * throwing `Problem` — `startSession` refuses a suspended or soft-deleted
 * account with `invalidCredentials`, and it has three LEGACY call sites
 * (`POST /session`, signup, `PUT /theta/activate/:token`).
 *
 * With no branch for it, such a failure fell through to the generic 4xx arm
 * below, which reads `statusCode` off the error and stamps `bad_request` on
 * everything. MEASURED on the live legacy surface: a suspended account posting
 * to `/theta/session` got `401 {"error_code":"bad_request"}` — a status this
 * file's own table documents as NOT USED, and a code that says the request was
 * malformed when the account was refused. The Danish sentence was right, which
 * is why nobody saw it: next-app renders `data.error`.
 *
 * TWO THINGS THE TRANSLATION HAS TO DO, and they are the two divergences
 * `toProblem()` documents in the other direction:
 *
 *   1. THE STATUS. 401 does not exist here. `unauthenticated` becomes
 *      `403 not_signed_in` and `invalidCredentials` becomes
 *      `403 invalid_credentials`, which is what every other failed sign-in on
 *      this surface already answers.
 *   2. THE CODE. `error_code` is the stable half of the body; a client keying
 *      on it must see the same value for the same failure whichever module
 *      raised it.
 *
 * This table is deliberately not a second copy of the catalogue: a problem code
 * with no entry falls back to the LEGACY CODE FOR ITS STATUS, so a new v1 code
 * reaching this funnel is reported as the right KIND of failure rather than as
 * a 500 or as "bad_request". `fields` is dropped — the legacy shape has no
 * place for per-field detail, and the messages are already joined into
 * `errors`.
 */
const PROBLEM_TO_LEGACY: Partial<Record<ProblemCode, ErrorCode>> = {
  badRequest: "bad_request",
  unknownParameter: "bad_request",
  cursorMismatch: "bad_request",
  scopeRequired: "bad_request",
  readOnlyField: "bad_request",
  unauthenticated: "not_signed_in",
  invalidCredentials: "invalid_credentials",
  forbidden: "forbidden",
  membershipRequired: "forbidden",
  clientHeaderRequired: "bad_csrf",
  notFound: "not_found",
  conflict: "conflict",
  validationFailed: "unprocessable",
  rateLimited: "rate_limited",
  internalError: "internal_error",
  notImplemented: "not_implemented",
};

/** The fallback for a code this file has never heard of. Status only. */
function legacyCodeForStatus(status: number): ErrorCode {
  if (status === 404) return "not_found";
  if (status === 409) return "conflict";
  if (status === 422) return "unprocessable";
  if (status === 429) return "rate_limited";
  if (status === 401 || status === 403) return "forbidden";
  if (status >= 500) return "internal_error";
  return "bad_request";
}

export function fromProblem(problem: Problem): ApiError {
  const code =
    PROBLEM_TO_LEGACY[problem.code] ?? legacyCodeForStatus(problem.statusCode);
  // 401 is not spoken here (see the status table at the top of the file), and
  // a code's own legacy status is the truth for every other case.
  const status = problem.statusCode === 401 ? 403 : problem.statusCode;
  return new ApiError(status, code, [problem.message]);
}

/** zod issues -> the one error shape, one readable line per bad field. */
export function fromZod(err: ZodError): ApiError {
  const messages = err.issues.map((issue) => {
    const path = issue.path.join(".");
    return path ? `${path}: ${issue.message}` : issue.message;
  });
  return new ApiError(422, "unprocessable", messages);
}

/**
 * The single place a response body for a failure is produced. Registered on
 * the Fastify instance in src/server.ts; route code throws, it never
 * hand-writes an error body.
 */
export function installErrorHandler(app: FastifyInstance): void {
  app.setNotFoundHandler((_req: FastifyRequest, reply: FastifyReply) => {
    const err = notFound(t(errorMessages).unknownEndpoint);
    return reply.code(err.statusCode).send(err.toBody());
  });

  app.setErrorHandler((error, request, reply) => {
    /**
     * A RESPONSE THAT HAS ALREADY STARTED CANNOT BE REPLACED WITH A PROBLEM
     * DOCUMENT, AND TRYING KILLS THE PROCESS.
     *
     * Observed on stage: a client aborted `GET /api/v1/media/:id/:rendition`
     * mid-stream, the byte route's own guard threw, and this handler answered
     * by sending a JSON object onto a reply whose content type was already
     * `image/*` and whose headers were already on the wire. Fastify raised
     * FST_ERR_REP_INVALID_PAYLOAD_TYPE, this handler ran again on THAT, and the
     * resulting ERR_HTTP_HEADERS_SENT escaped `writeHead` as an uncaught
     * exception — so one aborted image download took the whole backend down and
     * systemd restarted it. `NRestarts=11` over one afternoon of e2e runs.
     *
     * Once the head is sent the only honest signal left is an incomplete body,
     * which is exactly what destroying the socket produces: the client sees a
     * truncated response rather than an image with JSON stapled to the end.
     * The error is still logged — that is the half that matters here.
     */
    if (reply.raw.headersSent || reply.sent) {
      request.log.error(
        { err: error },
        "error raised after the response had already begun; destroying the connection",
      );
      reportError(error, { requestId: request.id, where: "after-response" });
      reply.raw.destroy();
      return reply;
    }

    if (error instanceof ApiError) {
      // 501 is a route nobody has built yet, not a fault — logging it with a
      // stack trace would bury the real 5xx we care about under the whole
      // stubbed route table.
      if (error.statusCode >= 500 && error.statusCode !== 501) {
        request.log.error({ err: error }, "api error");
        reportError(error, { requestId: request.id, where: "api-error" });
      }
      return reply.code(error.statusCode).send(error.toBody());
    }

    if (error instanceof ZodError) {
      const api = fromZod(error);
      return reply.code(api.statusCode).send(api.toBody());
    }

    // Shared code that both surfaces call throws these; see `fromProblem`.
    if (error instanceof Problem) {
      const api = fromProblem(error);
      if (api.statusCode >= 500 && api.statusCode !== 501 && !error.expected) {
        request.log.error({ err: error }, "api error");
        reportError(error, { requestId: request.id, where: "problem" });
      }
      const reply2 =
        error.retryAfter == null
          ? reply
          : reply.header("retry-after", String(error.retryAfter));
      return reply2.code(api.statusCode).send(api.toBody());
    }

    if (isPolicyRefusal(error)) {
      request.log.error(
        { err: error },
        "database policy refused what the route gate allowed (SQLSTATE 42501)",
      );
      reportError(error, { requestId: request.id, where: "rls-refusal" });
      const api = forbidden();
      return reply.code(api.statusCode).send(api.toBody());
    }

    // Fastify's own schema/parse failures arrive as plain errors with a
    // statusCode. Anything 4xx is the caller's fault and is reported verbatim.
    const raw = error as { statusCode?: unknown; message?: unknown };
    const status = typeof raw.statusCode === "number" ? raw.statusCode : 500;
    if (status >= 400 && status < 500) {
      const api = new ApiError(status, "bad_request", [
        typeof raw.message === "string" && raw.message
          ? raw.message
          : t(errorMessages).badRequest,
      ]);
      return reply.code(status).send(api.toBody());
    }

    request.log.error({ err: error }, "unhandled error");
    reportError(error, { requestId: request.id, where: "unhandled" });
    const api = new ApiError(500, "internal_error", [
      t(errorMessages).internalError,
    ]);
    return reply.code(500).send(api.toBody());
  });
}

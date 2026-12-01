import type { FastifyInstance, FastifyRequest } from "fastify";
import { badRequest } from "./errors.ts";
import { t } from "../lib/i18n.ts";
import httpMessages from "../messages/http.ts";

/**
 * NUL bytes never reach the driver.
 *
 * `GET /theta/search?q=%00`, `/theta/groups/:id/members?search=%00` and
 * `/theta/groups/by-slug/%00` all used to answer 500. Not injection — the
 * parameter was correctly bound — but Postgres refuses `\u0000` inside a text
 * value, so the driver threw after the handler had done its work, and the
 * error handler logged it as an unhandled 5xx.
 *
 * That is a log-flood button anyone on the internet can hold down, and it is
 * indistinguishable in the logs from a real fault. One malformed-input check
 * turns it into a 400 that is never logged.
 *
 * A hook rather than a Zod refinement on each field, because there are ~60
 * string parameters across nine route modules and the next one added would be
 * the next 500. A NUL byte is not a value any of them can legitimately carry:
 * it cannot survive a Postgres `text` column, JSON does not produce one from
 * `\u0000` by accident, and no Danish group slug contains one. It is the same
 * shape as Rails' own `ActionDispatch::Http::Parameters` guard, which is why
 * the plugin never saw this class of error.
 *
 * REJECT, NOT STRIP. Stripping would silently turn `"a\0b"` into a search for
 * `"ab"` and a slug lookup into a different group's page.
 *
 * Scope: the query string, the path parameters and the parsed body. Headers and
 * cookies are excluded — Node's HTTP parser rejects a NUL in a header before
 * this hook could see it, and a cookie value is opaque to us.
 */

/** Written as an escape on purpose: a literal NUL in a source file is unreadable. */
const NUL = "\u0000";

/** Depth cap: a body is a tree, and a deep one must not become a stack blow-up. */
const MAX_DEPTH = 12;

function containsNul(value: unknown, depth = 0): boolean {
  if (depth > MAX_DEPTH) return false;
  if (typeof value === "string") return value.includes(NUL);
  if (Array.isArray(value)) return value.some((v) => containsNul(v, depth + 1));
  if (value !== null && typeof value === "object") {
    for (const [key, v] of Object.entries(value)) {
      if (key.includes(NUL) || containsNul(v, depth + 1)) return true;
    }
  }
  return false;
}

/**
 * The request target, DECODED.
 *
 * `request.url` is the raw target off the request line, so a `%00` in it is
 * still three ASCII characters. Testing THAT string for a literal NUL — which
 * is what this guard used to do — is a branch that can never fire, and the
 * comment above it claimed the opposite. Fastify decodes only the segments it
 * bound to a declared parameter, so the decoded target is the one place a
 * `%00` in an undeclared segment (a wildcard route, or a path a handler
 * re-parses out of `request.url` itself) is visible at all.
 *
 * Only attempted when the target really contains a `%`. A malformed escape
 * sequence is not this function's problem: it cannot decode to a NUL, and the
 * params/query/body checks below still run.
 */
function decodedUrlHasNul(url: string | undefined): boolean {
  if (typeof url !== "string" || !url.includes("%")) return false;
  try {
    return decodeURIComponent(url).includes(NUL);
  } catch {
    return false;
  }
}

/** Exported for the test; the hook is the only production caller. */
export function requestHasNulByte(request: {
  url?: string | undefined;
  params?: unknown;
  query?: unknown;
  body?: unknown;
}): boolean {
  if (decodedUrlHasNul(request.url)) return true;
  return (
    containsNul(request.params) ||
    containsNul(request.query) ||
    containsNul(request.body)
  );
}

/**
 * Registered in `buildServer()` after the body parsers and before the routes,
 * so `request.body` is already parsed when this runs.
 */
export function installNulByteGuard(app: FastifyInstance): void {
  app.addHook("preValidation", async (request: FastifyRequest) => {
    if (requestHasNulByte(request)) {
      throw badRequest(t(httpMessages).nulByte);
    }
  });
}

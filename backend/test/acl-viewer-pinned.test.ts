import { writeFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { randomBytes } from "node:crypto";
import { hashToken, mintToken } from "../src/auth/tokens.ts";
import { admin, closeFactories } from "./factories.ts";
import { buildWorld, type World } from "./acl-world.ts";

/**
 * IS `app.user_id` SET ON *EVERY* ROUTE?
 *
 * `src/auth/plugin.ts` promises that a handler touches the database only
 * inside `request.data()`, which is the only thing that issues
 * `set_config('app.user_id', …, true)`. `test/chokepoint.test.ts` argues that
 * STATICALLY, from import graphs. This file checks it DYNAMICALLY: it traces
 * every statement the application connection sends while each route is being
 * served, and fails on any query that ran outside a transaction, or inside one
 * where no viewer had been pinned.
 *
 * SINCE STEP 4 THE TABLE IS `/api/v1` PLUS TWO ROOT ROUTES (`/health` and the
 * `GET /uploads/*` compatibility path). Nothing about the mechanism changed —
 * it never read a route list — but the credentials did: `/api/v1` refuses a
 * mutation without `X-Theta-Client` (D6 replaced the CSRF token), and D13
 * refuses several without an `Idempotency-Key`. Both are sent on every probe,
 * because a request refused in an onRequest hook never reaches a handler and
 * therefore traces NOTHING — a route that 400s early is a silent hole in this
 * sweep rather than a passing one, which is exactly the failure the assertion
 * on `transactions` below exists to make visible.
 *
 * Two seams, both mocked at the module boundary so `src/` is untouched:
 *   - `fastify`  wrapped so an `onRoute` hook can enumerate the real routing
 *                table (every route there is, not a list somebody maintains).
 *   - `postgres` wrapped to install postgres.js's `debug` hook, which reports
 *                every statement WITH the connection it went out on — enough
 *                to reconstruct each transaction exactly.
 */

const hoisted = vi.hoisted(() => ({
  routes: [] as Array<{ method: string | string[]; url: string }>,
  statements: [] as Array<{ url: string; conn: number; sql: string }>,
  recording: { on: false },
}));

vi.mock("fastify", async (importOriginal) => {
  const actual = (await importOriginal()) as {
    default: (opts?: unknown) => FastifyInstance;
  };
  const factory = (opts?: unknown) => {
    const instance = actual.default(opts);
    instance.addHook("onRoute", (route) => {
      hoisted.routes.push({ method: route.method, url: route.url });
    });
    return instance;
  };
  return { ...actual, default: Object.assign(factory, actual.default) };
});

vi.mock("postgres", async (importOriginal) => {
  const actual = (await importOriginal()) as {
    default: (url: string, opts?: Record<string, unknown>) => unknown;
  };
  const factory = (url: string, opts: Record<string, unknown> = {}) =>
    actual.default(url, {
      ...opts,
      debug: (conn: number, query: string) => {
        if (!hoisted.recording.on) return;
        hoisted.statements.push({ url, conn, sql: query });
      },
    });
  return { ...actual, default: Object.assign(factory, actual.default) };
});

let app: FastifyInstance;
let world: World;
let appUrl: string;

beforeAll(async () => {
  const { buildServer } = await import("../src/server.ts");
  app = await buildServer();
  await app.ready();
  world = await buildWorld(app);
  appUrl = process.env.DATABASE_URL!;
}, 120_000);

afterAll(async () => {
  await app?.close();
  await closeFactories();
});

/** postgres.js's own connection warm-up, not application traffic. */
function isPlumbing(text: string): boolean {
  const s = text.toLowerCase();
  return (
    s.includes("pg_catalog") ||
    s.includes("pg_type") ||
    s.startsWith("set ") ||
    s === "" ||
    s.startsWith("listen") ||
    s.startsWith("unlisten")
  );
}

const TX_START = /^\s*begin\b/i;
const TX_END = /^\s*(commit|rollback)\b/i;
const PIN = /set_config\(\s*'app\.user_id'/i;

interface Violation {
  route: string;
  reason:
    | "outside-transaction"
    | "no-viewer-pinned"
    | "admin-connection-in-request";
  sql: string;
}

/** Replay one request's statements and report anything unpinned. */
function analyse(route: string, statements: typeof hoisted.statements): Violation[] {
  const state = new Map<number, { inTx: boolean; pinned: boolean }>();
  const found: Violation[] = [];

  for (const s of statements) {
    const text = s.sql.replace(/\s+/g, " ").trim();
    if (isPlumbing(text)) continue;

    /**
     * The admin connection is the table owner and holds BYPASSRLS. It is
     * legitimate for migrations and background jobs; inside a request it means
     * the policies do not apply at all, so it is the WORST possible finding
     * here and must not be skipped. `withSystemData()` in
     * src/data/notifications.ts is exactly such a handle and it is exported
     * through the `src/data` barrel, so a route CAN reach one.
     */
    if (s.url !== appUrl) {
      found.push({
        route,
        reason: "admin-connection-in-request",
        sql: text.slice(0, 160),
      });
      continue;
    }

    const st = state.get(s.conn) ?? { inTx: false, pinned: false };
    state.set(s.conn, st);

    if (TX_START.test(text)) {
      st.inTx = true;
      st.pinned = false;
      continue;
    }
    if (TX_END.test(text)) {
      st.inTx = false;
      st.pinned = false;
      continue;
    }
    if (PIN.test(text)) {
      st.pinned = true;
      continue;
    }
    if (!st.inTx) {
      found.push({ route, reason: "outside-transaction", sql: text.slice(0, 160) });
    } else if (!st.pinned) {
      found.push({ route, reason: "no-viewer-pinned", sql: text.slice(0, 160) });
    }
  }
  return found;
}

/**
 * Query strings for the routes that answer without touching the database when
 * their filter is absent (a search with no term is not a search).
 */
const QUERY: Record<string, string> = {
  "/api/v1/search": "?q=kanariefugl",
  "/api/v1/users": "?q=zq",
  "/api/v1/groups": "?q=zq",
  "/api/v1/link-previews": "?url=https%3A%2F%2Fx.test%2Fa",
};

/** A concrete URL for a route pattern, using real ids from the world. */
function concrete(pattern: string, w: World): string {
  const g = w.groups.priv;
  const suffix = QUERY[pattern] ?? "";
  // `/messages/:id/...` takes a MESSAGE id, not a group id, and `:id` is the
  // last substitution below — so it is spelled here rather than fought with.
  if (pattern.startsWith("/api/v1/messages/")) {
    return pattern
      .replace(":id", String(w.dmMessageId))
      .replace(":emoji", "%E2%9D%A4%EF%B8%8F");
  }
  return (
    pattern
    .replace(":slug", g.slug)
    // D8: `{ref}` is an id OR a slug in one segment. The slug exercises the
    // arm that has to look the group up before it can pin anything.
    .replace(":ref", g.slug)
    .replace(":rendition", "full")
    .replace(":letter", "a")
    .replace(":file", "48.png")
    .replace(":shortcode", "zqprivemoji")
    .replace(":emoji", "%E2%9D%A4%EF%B8%8F")
    .replace(":pollId", "1")
    .replace(":token", "sometoken")
    .replace(":userId", String(w.actor.member!.id))
    .replace(":messageId", String(w.dmMessageId))
    .replace(":id", String(g.id)) + suffix
  );
}

/**
 * A brand-new session cookie for every probe.
 *
 * The sweep drives DESTRUCTIVE routes as well as reads, and some of them
 * (`DELETE /sessions/current`, `DELETE /groups/{ref}/membership`) change the
 * actor out from under the rest of the run — the first draft of this test
 * signed itself out on route 4 and then traced 146 routes as an anonymous
 * user, which traces almost nothing. Minting per probe keeps every route
 * reaching its handler.
 */
async function freshCookie(userId: number): Promise<string> {
  const token = mintToken();
  await admin`
    INSERT INTO sessions (user_id, token_hash, expires_at)
    VALUES (${userId}, ${hashToken(token)}, now() + interval '1 day')`;
  return `_t=${token}`;
}

describe("app.user_id is pinned on every route", () => {
  it("traces every registered route and finds no unpinned query", async () => {
    // De-duplicate: Fastify reports one onRoute entry per method.
    const seen = new Set<string>();
    const targets: Array<{ method: string; url: string }> = [];
    for (const r of hoisted.routes) {
      for (const m of Array.isArray(r.method) ? r.method : [r.method]) {
        if (m === "HEAD" || m === "OPTIONS") continue;
        const key = `${m} ${r.url}`;
        if (seen.has(key)) continue;
        seen.add(key);
        targets.push({ method: m, url: r.url });
      }
    }
    expect(targets.length, "no routes were captured").toBeGreaterThan(100);

    const violations: Violation[] = [];
    const touched: Array<{
      route: string;
      status: number;
      statements: number;
      /** How many viewer-pinned transactions the request opened. One is the
       * session lookup in the onRequest hook; two or more means the HANDLER
       * itself reached the database. */
      transactions: number;
      sql: string[];
    }> = [];

    for (const actorKey of ["anon", "member", "siteadmin"]) {
      const actor = world.actor[actorKey] ?? { key: "anon", id: null, cookie: null };
      for (const target of targets) {
        const url = concrete(target.url, world);
        const cookie = actor.id == null ? "" : await freshCookie(actor.id);

        hoisted.statements.length = 0;
        hoisted.recording.on = true;
        let status = 0;
        try {
          const res = await app.inject({
            method: target.method as "GET",
            url,
            headers: {
              ...(cookie === "" ? {} : { cookie }),
              // D6 replaced the CSRF token on /api/v1; D13 wants a key on the
              // writes that declare one. Both on every probe — see the header.
              "x-theta-client": "theta-test/1.0",
              "idempotency-key": randomBytes(16).toString("hex"),
              ...(target.method === "GET" || target.method === "DELETE"
                ? {}
                : { "content-type": "application/json" }),
            },
            ...(target.method === "GET" || target.method === "DELETE"
              ? {}
              : { payload: JSON.stringify({}) }),
          });
          status = res.statusCode;
        } finally {
          hoisted.recording.on = false;
        }

        const captured = [...hoisted.statements];
        const label = `${actorKey} ${target.method} ${target.url}`;
        const appOnly = captured
          .filter((s) => s.url === appUrl)
          .map((s) => s.sql.replace(/\s+/g, " ").trim())
          .filter((s) => !isPlumbing(s));
        touched.push({
          route: label,
          status,
          statements: appOnly.length,
          transactions: appOnly.filter((s) => TX_START.test(s)).length,
          sql: appOnly.map((s) => s.slice(0, 120)),
        });
        violations.push(...analyse(label, captured));
      }
    }

    writeFileSync(
      process.env.ACL_PIN_REPORT ?? "/tmp/acl-viewer-pinned.json",
      JSON.stringify({ routes: targets.length, touched, violations }, null, 2),
    );

    expect(
      violations.slice(0, 40),
      `${violations.length} unpinned statements`,
    ).toEqual([]);
  }, 600_000);
});

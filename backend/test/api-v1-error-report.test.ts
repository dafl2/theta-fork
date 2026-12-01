import Fastify, { type FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * OSO-1362: a 5xx under /api/v1 reaches Sentry, not only the log.
 *
 * Until this, the v1 handler (`installProblemHandler`) logged its 5xx and never
 * called `reportError`, so the Sentry alert rules (OSO-650) were blind to every
 * server error the app and the web client actually hit; only the legacy
 * handler in `errors.ts` reported. The scope below installs the REAL handler,
 * the same way `http-error-after-headers.test.ts` does, because the production
 * v1 scope is closed to test routes.
 *
 * The handler is imported AFTER `vi.resetModules()`: the shared setup file has
 * already loaded `problems.ts` with the real `sentry.ts` in this worker, and a
 * cached module would never see the mock below.
 */
vi.mock("../src/sentry.ts", () => ({
  reportError: vi.fn(),
  startErrorTracking: () => false,
  stopErrorTracking: async () => {},
}));

let reported: ReturnType<typeof vi.fn>;
let app: FastifyInstance;
/** What the handler logged, one parsed pino line each. */
const logged: Array<{ msg?: string; err?: { message?: string } }> = [];

/** Sends a head, then fails: the state a client abort mid-download leaves the reply in. */
function failAfterHead(error: Error) {
  return async (_request: unknown, reply: { raw: { writeHead(status: number): unknown; write(chunk: string): unknown } }) => {
    reply.raw.writeHead(200);
    reply.raw.write("x");
    throw error;
  };
}

beforeAll(async () => {
  vi.resetModules();
  const { installProblemHandler, Problem } = await import(
    "../src/http/problems.ts"
  );
  reported = vi.mocked((await import("../src/sentry.ts")).reportError);
  app = Fastify({
    logger: { level: "error", stream: { write: (line: string) => void logged.push(JSON.parse(line)) } },
  });
  await app.register(
    async (scope) => {
      installProblemHandler(scope);
      scope.get("/bug", async () => {
        throw new Error("a plain bug");
      });
      scope.get("/expected", async () => {
        throw new Problem("placesUnavailable", { expected: true });
      });
      scope.get("/refused", async () => {
        throw new Problem("forbidden");
      });
      scope.get(
        "/aborted",
        failAfterHead(Object.assign(new Error("premature close"), { code: "ERR_STREAM_PREMATURE_CLOSE" })),
      );
      scope.get("/reset", failAfterHead(Object.assign(new Error("read ECONNRESET"), { code: "ECONNRESET" })));
      scope.get("/after-head", failAfterHead(new Error("a bug after the head")));
      scope.get("/rls", async () => {
        throw Object.assign(new Error("permission denied"), { code: "42501" });
      });
    },
    { prefix: "/api/v1" },
  );
  await app.ready();
});

afterAll(async () => {
  await app.close();
});

beforeEach(() => {
  reported.mockClear();
  logged.length = 0;
});

describe("the /api/v1 error handler reports to Sentry", () => {
  it("reports an unhandled 500 with the request id", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/bug" });
    expect(res.statusCode).toBe(500);
    expect(reported).toHaveBeenCalledTimes(1);
    const [error, context] = reported.mock.calls[0] as [
      Error,
      { where: string; requestId?: string },
    ];
    expect(error.message).toBe("a plain bug");
    expect(context.where).toBe("api-v1");
    expect(context.requestId).toBeTruthy();
  });

  it("does not report a 5xx the operator marked expected", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/expected" });
    expect(res.statusCode).toBeGreaterThanOrEqual(500);
    expect(reported).not.toHaveBeenCalled();
  });

  it("does not report a 4xx refusal", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/refused" });
    expect(res.statusCode).toBe(403);
    expect(reported).not.toHaveBeenCalled();
  });

  it("reports a database policy refusal even though it answers 403", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/rls" });
    expect(res.statusCode).toBe(403);
    expect(reported).toHaveBeenCalledTimes(1);
    expect((reported.mock.calls[0]![1] as { where: string }).where).toBe("api-v1-rls-refusal");
  });

  it("logs a client abort after the response began, and does not report it", async () => {
    for (const path of ["/api/v1/aborted", "/api/v1/reset"]) {
      await app.inject({ method: "GET", url: path }).catch(() => undefined);
      expect(reported, path).not.toHaveBeenCalled();
      expect(logged.some((l) => l.msg?.includes("after the response had already begun")), path).toBe(true);
      logged.length = 0;
    }
  });

  it("reports any other error after the response began", async () => {
    await app.inject({ method: "GET", url: "/api/v1/after-head" }).catch(() => undefined);
    expect(reported).toHaveBeenCalledTimes(1);
    expect((reported.mock.calls[0]![1] as { where: string }).where).toBe("api-v1-after-response");
    expect(logged.some((l) => l.msg?.includes("after the response had already begun"))).toBe(true);
  });
});

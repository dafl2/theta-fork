import type { AddressInfo } from "node:net";
import { request as httpRequest } from "node:http";
import { Readable } from "node:stream";
import Fastify, { type FastifyInstance, type FastifyReply } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { installProblemHandler } from "../src/http/problems.ts";
import { buildServer } from "../src/server.ts";

/**
 * An error after the headers are sent must not take the process with it.
 *
 * Observed on the port stage, and it cost an afternoon before it was believed:
 * `NRestarts=11` on theta-port-backend, e2e failures that moved between runs,
 * and — because the failures moved — a diagnosis of "flaky tests" that was
 * wrong twice before this turned up in the journal.
 *
 * The chain, one aborted image download long:
 *
 *   1. A client hangs up during `GET /api/v1/media/:id/:rendition`. Fastify
 *      logs "stream closed prematurely"; the handler has nothing left to
 *      return.
 *   2. `define-route.ts`'s bytes guard read that as "the handler declared bytes
 *      and sent nothing" — a real bug when it happens, but not this — and
 *      threw.
 *   3. The v1 error handler answered by sending a JSON problem document onto a
 *      reply whose content type was already `image/*` and whose headers were
 *      already on the wire: FST_ERR_REP_INVALID_PAYLOAD_TYPE.
 *   4. Which re-entered the error handler, which tried to send again:
 *      ERR_HTTP_HEADERS_SENT, thrown from `writeHead`, outside any promise
 *      anyone was awaiting — an uncaught exception. The process exited and
 *      systemd restarted it.
 *
 * So an anonymous GET that the caller aborts was a remote restart of the whole
 * backend. Steps 2 and 3 are both fixed; this pins step 3, the one that turns
 * ANY post-header error — not just this one — into an outage.
 *
 * The guard lives in two handlers and both are pinned here.
 * `src/http/errors.ts` answers for the root instance and
 * `src/http/problems.ts` for the `/api/v1` scope; each carries its own copy,
 * and until OSO-419 only the first was covered — removing the `problems.ts`
 * guard left this file green, which was measured rather than assumed. The
 * second suite says why reaching the v1 one needs a scope of its own.
 *
 * The routes below reach the failing state directly by writing their own head
 * before throwing, because reproducing it through a real aborted stream is a
 * race and this is not. What is asserted is not the status code (there is no
 * way to change a status that is already on the wire) but that THE SERVER IS
 * STILL THERE afterwards.
 */

/**
 * The production shape, not an approximation of it. The stack in the journal
 * ran through `wrap-thenable.js:75` — Fastify's path for a handler whose promise
 * REJECTS AFTER it already called `reply.send()`. So the reply must be a
 * Fastify-sent stream (content type `image/png`, head on the wire, serializer
 * bypassed) and the throw must land after it, which is what the `setImmediate`
 * loop below guarantees.
 *
 * Get this wrong — write the head with `reply.raw.writeHead` instead — and the
 * probe passes with the fix REVERTED, because Fastify still holds a JSON
 * serializer for a reply it does not know has begun. That version was written
 * first and proved nothing.
 */
async function throwAfterSend(reply: FastifyReply): Promise<never> {
  const stream = new Readable({ read() {} });
  stream.push(Buffer.alloc(64, 1));
  // Deliberately never pushed `null`: an unfinished stream is what an aborted
  // download leaves behind, and it keeps `reply.sent` false.
  reply.type("image/png").send(stream);

  /**
   * WAIT FOR THE HEAD TO ACTUALLY REACH THE SOCKET. `reply.sent` is
   * `raw.writableEnded`, which an open stream never sets, so the rejection
   * below takes Fastify's `reply.send(err)` path either way — but the crash
   * needs `headersSent`, and a bare `setImmediate` is not long enough to
   * guarantee it. Bounded so a change in flush timing fails the test instead of
   * hanging it.
   */
  for (let i = 0; i < 1000 && !reply.raw.headersSent; i++) {
    await new Promise((resolve) => setImmediate(resolve));
  }
  // Exactly what the media route's bytes guard used to raise on an abort.
  throw new Error("GET /media/:id/:rendition declared bytes and sent nothing");
}

/**
 * Resolves with whatever arrived, including nothing. Destroying the connection
 * IS the fix working, so the transport error it produces ("socket hang up" /
 * ECONNRESET) is an expected outcome here, recorded as `hungUp` rather than
 * thrown.
 */
function httpGet(
  url: string,
): Promise<{ status: number; body: string; hungUp: boolean }> {
  return new Promise((resolve) => {
    let status = 0;
    let body = "";
    let hungUp = false;
    const done = (): void => resolve({ status, body, hungUp });

    const req = httpRequest(url, (res) => {
      status = res.statusCode ?? 0;
      res.on("data", (c) => (body += String(c)));
      res.on("close", done);
      res.on("error", () => {
        hungUp = true;
        done();
      });
    });
    req.on("error", () => {
      hungUp = true;
      done();
    });
    req.end();
  });
}

describe("an error raised after the response has begun", () => {
  let app: FastifyInstance;
  let base: string;

  beforeAll(async () => {
    app = await buildServer();

    // Registered on the ROOT instance, which is what puts the rejection in
    // front of `src/http/errors.ts`' handler rather than the v1 one.
    app.get("/__test__/throw-after-send", async (_request, reply) =>
      throwAfterSend(reply),
    );

    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  const get = (path: string): ReturnType<typeof httpGet> =>
    httpGet(`${base}${path}`);

  it("does not staple a problem document onto a response already begun", async () => {
    const res = await get("/__test__/throw-after-send");

    /**
     * The connection is cut, and cutting it is the point: once a head is on
     * the wire the status cannot be corrected, so the only honest thing left
     * to tell the client is "this response is incomplete". A truncated
     * response is what every HTTP client already knows how to distrust.
     * `reply.raw.end()` would be the wrong fix — it would report an aborted
     * image as a complete one.
     */
    expect(
      res.hungUp || res.body === "",
      "the response must be cut short rather than completed with a body",
    ).toBe(true);
    expect(
      res.body,
      "and it must never gain a JSON error body: an image with a problem " +
        "document appended is not a readable anything",
    ).not.toContain("internal_error");
  });

  it("is still serving afterwards", async () => {
    // THE ASSERTION THIS FILE EXISTS FOR. Before the fix this request could not
    // be answered, because the process handling it had exited.
    const meta = await get("/api/v1/meta");
    expect(
      meta.status,
      "the server survived an error raised mid-response",
    ).toBe(200);
  });
});

/**
 * …and the same error inside the /api/v1 scope — OSO-419.
 *
 * The crash that started all of this was an anonymous `GET /api/v1/media/…`,
 * so the handler it actually went through was `src/http/problems.ts`, not
 * `errors.ts`. The suite above pins the wrong one of the two.
 *
 * THE REAL SCOPE CANNOT BE REACHED FROM A TEST FILE, and that is a feature:
 * `apiV1Routes` is registered as one encapsulated plugin so its compilers,
 * guards and error handler stop at its boundary (see `src/routes/v1/index.ts`).
 * Nothing outside can add a route inside it. The two ways to cover the guard
 * anyway are a test-only probe route compiled into the production scope, or a
 * scope of one's own with the REAL handler installed into it — and this is the
 * second, because a flag that registers routes in production so that a test can
 * call them is a permanent hole kept open by a boolean.
 *
 * What is shared with production is the thing under test: `installProblemHandler`
 * is imported, not reimplemented, so deleting the `headersSent` guard from it
 * turns this suite red. That was verified in both directions.
 *
 * WHAT IS NOT COVERED, said plainly: this does not prove that the media route
 * reaches this handler — `defineRoute`'s bytes guard and the route's own abort
 * handling sit in between, and `test/media.test.ts` owns those. It proves the
 * last link, which is the one that turned any post-header error into an outage.
 */
describe("an error raised after the response has begun, under /api/v1", () => {
  let app: FastifyInstance;
  let base: string;

  beforeAll(async () => {
    app = Fastify();

    /**
     * One encapsulated scope, exactly as `src/server.ts` registers the real
     * one: the handler must be resolved from the INNER scope for this to be
     * testing anything. `Fastify()` has no error handler of its own beyond the
     * framework default, so if `installProblemHandler` were not reached the
     * probe would take the default path and the guard would go untested — which
     * is why the liveness probe below lives in the same scope rather than on
     * the root.
     */
    await app.register(
      async (scope) => {
        installProblemHandler(scope);
        scope.get("/media/1/full", async (_request, reply) =>
          throwAfterSend(reply),
        );
        scope.get("/meta", async () => ({ data: { ok: true } }));
      },
      { prefix: "/api/v1" },
    );

    await app.listen({ port: 0, host: "127.0.0.1" });
    const { port } = app.server.address() as AddressInfo;
    base = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    await app.close();
  });

  const get = (path: string): ReturnType<typeof httpGet> =>
    httpGet(`${base}${path}`);

  it("does not staple a problem document onto a response already begun", async () => {
    const res = await get("/api/v1/media/1/full");

    expect(
      res.hungUp || res.body === "",
      "the response must be cut short rather than completed with a body",
    ).toBe(true);
    /**
     * `internalError` is the /api/v1 envelope's code for an unhandled throw
     * (`toProblem`), so its presence in the body IS the handler having written
     * a problem document onto an image. The root suite watches for
     * `internal_error`, which is the other surface's spelling; they are
     * different strings on purpose.
     */
    expect(
      res.body,
      "and it must never gain a problem document: an image with JSON stapled " +
        "to the end is not a readable anything",
    ).not.toContain("internalError");
  });

  it("is still serving afterwards", async () => {
    const meta = await get("/api/v1/meta");
    expect(
      meta.status,
      "the server survived an error raised mid-response inside the v1 scope",
    ).toBe(200);
  });
});

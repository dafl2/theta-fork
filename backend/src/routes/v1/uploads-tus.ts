import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { ANONYMOUS, uploadsRepo, withData } from "../../data/index.ts";
import type { UploadRow } from "../../data/uploads.ts";
import { SIGNED } from "../../http/define-route.ts";
import { Problem } from "../../http/problems.ts";
import {
  abandonTusUpload,
  completeTusUpload,
  readTusToken,
  TUS_PATH,
  TUS_TOKEN_HEADER,
  TusTooLong,
  tusHandle,
  tusKey,
  tusOffset,
  tusSink,
} from "../../modules/uploads/tus.ts";

/**
 * THE TUS ENDPOINT — OSO-1450 stage 2. The protocol, the credential and the
 * storage are in `modules/uploads/tus.ts`; this is the HTTP edge.
 *
 * NOT `defineRoute`: these are not envelope routes and not part of the
 * OpenAPI contract (TUS is its own protocol, and both clients speak it through
 * a TUS client, not the generated one). They carry the visibility marker by
 * hand, as `/openapi.json` does — `SIGNED`, because the ticket's token is the
 * credential — and are exempt from the `X-Theta-Client` guard for the same
 * reason the one-click unsubscribe is (`http/client-header.ts`).
 *
 * THE BODY IS NEVER PARSED. The `application/offset+octet-stream` parser below
 * hands Fastify nothing, so `request.raw` is still the unread socket when the
 * PATCH handler streams it into the store, a part at a time. The 5 MB
 * `bodyLimit` does not apply to a parser that does not read; the declared
 * length is the limit, enforced while streaming.
 */
export async function uploadTusRoutes(app: FastifyInstance): Promise<void> {
  app.addContentTypeParser(OCTETS, (_request, _payload, done) =>
    done(null),
  );

  // On every answer, refusals included: a TUS client reads these, not a body.
  app.addHook("onSend", async (_request, reply) => {
    void reply.header("Tus-Resumable", "1.0.0").header("cache-control", "no-store");
  });

  // TUS 1.0 only; both clients send exactly this.
  app.addHook("preHandler", async (request) => {
    if (request.headers["tus-resumable"] !== "1.0.0") throw new Problem("versionMismatch");
  });

  const route = (
    method: "POST" | "HEAD" | "PATCH" | "DELETE",
    url: string,
    handler: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>,
  ) =>
    app.route({
      method,
      url,
      config: { thetaVisibility: SIGNED, thetaTier: "internal" },
      schema: { hide: true },
      handler,
    });

  /**
   * Create. The row exists already, so this only opens the half-written
   * object, once; on an upload under way it changes nothing (see `tus.ts`).
   */
  route("POST", "/uploads/tus", async (request, reply) => {
    const { row, length } = await authorized(request, null);
    if (Number(request.headers["upload-length"]) !== length) {
      // Also a client asking for Upload-Defer-Length: the size is in the ticket.
      throw new Problem("badRequest");
    }
    if (tusHandle(row) === "") {
      const sink = tusSink();
      const fresh = await sink.begin(tusKey(row), row.contentType);
      const ok = await withData(ANONYMOUS, (ctx) => uploadsRepo.setTusState(ctx, row.id, fresh));
      // Another create got there first: its object is the one, this one goes.
      if (!ok) await sink.abort(tusKey(row), fresh);
    }
    return reply.code(201).header("location", `${TUS_PATH}/${row.id}`).send();
  });

  route("HEAD", "/uploads/tus/:id", async (request, reply) => {
    const { row, length } = await authorized(request, idParam(request));
    const handle = tusHandle(row);
    let offset = length;
    if (handle != null) {
      offset = handle ? await tusOffset(row, handle, length) : 0;
      // Every byte was stored but the completion never ran (the pod died
      // after the last part): finish it now, or the client is told "done" for
      // a video nobody will ever process.
      if (handle && offset === length) await completeTusUpload(row, handle);
    }
    return reply
      .code(200)
      .header("upload-offset", String(offset))
      .header("upload-length", String(length))
      .send();
  });

  route("PATCH", "/uploads/tus/:id", async (request, reply) => {
    try {
      const { row, length } = await authorized(request, idParam(request));
      // Any other type was parsed by Fastify's own parsers, and the bytes with it.
      if (request.headers["content-type"]?.split(";")[0]?.trim() !== OCTETS) {
        throw new Problem("unsupportedMediaType");
      }
      const claimed = Number(request.headers["upload-offset"]);
      if (!Number.isSafeInteger(claimed) || claimed < 0) {
        throw new Problem("badRequest");
      }
      const handle = tusHandle(row);
      if (handle == null) {
        if (claimed !== length) throw new Problem("conflict");
        return reply.code(204).header("upload-offset", String(length)).send();
      }
      if (!handle) throw new Problem("notFound");

      const offset = await tusOffset(row, handle, length);
      if (claimed !== offset) throw new Problem("conflict");
      if (offset === length) {
        await completeTusUpload(row, handle);
        return reply.code(204).header("upload-offset", String(length)).send();
      }

      let reached: number;
      try {
        reached = await tusSink().write(tusKey(row), handle, offset, request.raw, length);
      } catch (err) {
        if (err instanceof TusTooLong) {
          throw new Problem("payloadTooLarge");
        }
        // The client went away mid-body. What reached the store stays there;
        // its next HEAD finds out how much. Nobody is listening for an answer.
        if (request.raw.destroyed) throw new Problem("badRequest");
        throw err;
      }
      if (reached === length) await completeTusUpload(row, handle);
      return reply.code(204).header("upload-offset", String(reached)).send();
    } catch (err) {
      // Refused before the body was read: close rather than let Node drain a
      // gigabyte nobody wants. The client retries over a fresh connection.
      if (!request.raw.readableEnded) void reply.header("connection", "close");
      throw err;
    }
  });

  /** Termination: tus-js-client's `abort(true)` when the member removes the file. */
  route("DELETE", "/uploads/tus/:id", async (request, reply) => {
    const { row } = await authorized(request, idParam(request));
    const handle = tusHandle(row);
    // Bytes already in are the video now; terminating that is not this route's.
    if (handle != null) await abandonTusUpload(row, handle);
    return reply.code(204).send();
  });
}

const OCTETS = "application/offset+octet-stream";

function idParam(request: FastifyRequest): number {
  return Number((request.params as { id?: string }).id);
}

/**
 * The token, then the row it names. A bad or expired token is a 403; a row
 * that is not a local upload is a 404, and one that already failed (swept,
 * terminated, refused) is a 410 — which tells tus-js-client not to resume.
 */
async function authorized(
  request: FastifyRequest,
  urlId: number | null,
): Promise<{ row: UploadRow; length: number }> {
  const raw = request.headers[TUS_TOKEN_HEADER.toLowerCase()];
  const token = readTusToken(Array.isArray(raw) ? raw[0] : raw);
  if (!token || (urlId != null && urlId !== token.uploadId)) throw new Problem("forbidden");
  const row = await withData(ANONYMOUS, (ctx) => uploadsRepo.findById(ctx, token.uploadId));
  if (!row || row.host !== "local") throw new Problem("notFound");
  if (row.status === "failed") throw new Problem("gone");
  return { row, length: token.length };
}

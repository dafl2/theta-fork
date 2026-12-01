import type { FastifyInstance } from "fastify";
import { handleProviderEvent } from "../modules/interop/verification/events.ts";

/**
 * `POST /hooks/verification/:slug` — a verification provider's signed events
 * (contracts §1, §6; the work is in modules/interop/verification/events.ts).
 *
 * A ROOT ROUTE, like the Bunny webhook (routes/webhooks/bunny.ts) and for the
 * same reasons: no session, no envelope, and authenticated by an HMAC over
 * the RAW body — so this scope keeps every body as the bytes that arrived,
 * whatever its content type (`application/cloudevents+json` is not one
 * Fastify parses anyway), and the override reaches nothing outside it. The
 * root `X-Theta-Client` rule exempts it (src/auth/plugin.ts) because a signed
 * sender cannot send that header and a cross-site form cannot forge the MAC.
 *
 * Registered by src/server.ts only with `THETA_INTEROP` on; reached from
 * outside through Next's `/hooks/verification/:slug` rewrite.
 */
export const VERIFICATION_HOOK_ROUTE = "/hooks/verification/:slug";

export async function verificationHookRoutes(app: FastifyInstance): Promise<void> {
  app.removeAllContentTypeParsers();
  app.addContentTypeParser("*", { parseAs: "buffer" }, (_request, body, done) => done(null, body));

  app.post<{ Params: { slug: string } }>(
    VERIFICATION_HOOK_ROUTE,
    { bodyLimit: 256 * 1024 },
    async (request, reply) => {
      const raw = request.body;
      if (!Buffer.isBuffer(raw)) return reply.code(400).send({ ok: false });
      const header = request.headers["x-signature"];
      const result = await handleProviderEvent(
        request.params.slug,
        raw,
        Array.isArray(header) ? header[0] : header,
      );
      if (result.status === 200) {
        request.log.info(
          { slug: request.params.slug, outcome: result.body.outcome },
          "verification provider event",
        );
      }
      return reply.code(result.status).send(result.body);
    },
  );
}

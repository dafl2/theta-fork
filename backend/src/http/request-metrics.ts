import type { FastifyInstance, FastifyRequest } from "fastify";
import { config } from "../config.ts";
import { httpRequestDuration, slowRequests, statusClass } from "../lib/metrics.ts";

/**
 * Every response's duration into theta_http_request_duration_seconds, by route
 * TEMPLATE (`/api/v1/groups/:ref`), and a warn line for every slow one.
 *
 * MEASURED AT onSend, NOT onResponse: from Fastify's onRequest to the payload
 * being ready — the handler, the database and every outbound call it awaited,
 * plus the event-loop wait in between. Measured with Fastify 5 on 2026-10-13:
 *   - a streamed body (media with MEDIA_PROTECTED_DELIVERY=stream): onSend at
 *     1 ms, onResponse at 610 ms. onResponse is the member's download, and
 *     every video would be a "slow request".
 *   - a client that hangs up while the handler runs: onSend still fires when
 *     the handler finishes, onResponse never does. Timing there would drop
 *     exactly the requests slow enough to be given up on.
 * Neither includes the time the request queued before Fastify saw it —
 * Traefik's histogram does (`theta:request_duration_seconds` by class), and
 * the gap between the two is that queue.
 *
 * A request no route matched is `unmatched`, never its URL: a scanner walking
 * random paths would otherwise mint a series per path.
 *
 * On the ROOT, before the routes: a root hook reaches every route, /health and
 * the compatibility paths included. /health is the kubelet's probe and is
 * excluded in the queries, not here, so its latency stays visible.
 */
export function installRequestMetrics(app: FastifyInstance): void {
  const slowMs = config().SLOW_REQUEST_MS;
  // onSend runs again if an onSend hook throws and the error handler answers;
  // the first time is the one that measures the handler.
  const timed = new WeakSet<FastifyRequest>();
  app.addHook("onSend", async (request, reply, payload) => {
    if (timed.has(request)) return payload;
    timed.add(request);
    const route = request.routeOptions.url ?? "unmatched";
    const ms = reply.elapsedTime;
    httpRequestDuration.observe(
      { method: request.method, route, status_class: statusClass(reply.statusCode) },
      ms / 1000,
    );
    if (slowMs > 0 && ms >= slowMs) {
      slowRequests.inc({ route });
      request.log.warn(
        { route, method: request.method, statusCode: reply.statusCode, ms: Math.round(ms) },
        "slow request",
      );
    }
    return payload;
  });
}

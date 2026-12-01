import { createServer, type Server } from "node:http";

/**
 * THE PROMETHEUS SCRAPE ENDPOINT, on its own port.
 *
 * Not a Fastify route: the API port is what Traefik and the Next proxy
 * expose, and `/metrics` must never be reachable from the internet. This
 * listener binds METRICS_PORT (9464 in the cluster, scraped by a PodMonitor
 * in theta-kube-setup monitoring/monitors.yaml) and answers `GET /metrics`
 * and nothing else. The worker has no HTTP surface otherwise; this is its
 * only port. unref'd, so it never keeps a process alive on shutdown.
 */
export function startMetricsServer(
  port: number,
  render: () => string | Promise<string>,
  host = "0.0.0.0",
): Server {
  const server = createServer(async (req, res) => {
    if (req.method !== "GET" || req.url !== "/metrics") {
      res.writeHead(404).end();
      return;
    }
    // Async since src/lib/metrics.ts: the worker's queue gauge reads pg-boss
    // at scrape time. A failed read is a 500 for this scrape (Prometheus marks
    // the target down), never an unhandled rejection.
    try {
      const body = await render();
      res.writeHead(200, { "content-type": "text/plain; version=0.0.4; charset=utf-8" }).end(body);
    } catch (err) {
      // eslint-disable-next-line no-console
      console.error(`[theta-metrics] render failed: ${(err as Error).message}`);
      res.writeHead(500).end();
    }
  });
  server.on("error", (err) => {
    // eslint-disable-next-line no-console
    console.error(`[theta-metrics] ${err.message}`);
  });
  server.listen(port, host);
  server.unref();
  return server;
}

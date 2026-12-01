import { SENTRY_DSN } from "@/lib/sentry-shared";

/**
 * SENTRY'S TUNNEL — the browser SDK posts its envelopes here (`tunnel` in
 * `instrumentation-client.ts`) and this forwards them to Sentry.
 *
 * A ROUTE HANDLER, NOT THE SDK'S `tunnelRoute` REWRITE, for two reasons the
 * rewrite gets wrong. It forwards every request header, so the member's `_t`
 * session cookie and their `X-Forwarded-For` would go to Sentry on each report;
 * here only the body leaves. And it takes the org, project and region from the
 * query string, so anyone could relay to ANY Sentry project through our IP;
 * here the destination comes from our own DSN, and an envelope for another one
 * is refused.
 */
export async function POST(request: Request) {
  if (!SENTRY_DSN) return new Response(null, { status: 404 });
  const ours = new URL(SENTRY_DSN);
  const projectId = ours.pathname.replace(/^\//, "");

  const envelope = await request.arrayBuffer();
  // The first line of an envelope is its JSON header, which carries the DSN
  // whenever the SDK is configured with a tunnel.
  const firstLine = new TextDecoder().decode(envelope.slice(0, 2048)).split("\n", 1)[0];
  let dsn: URL;
  try {
    dsn = new URL(JSON.parse(firstLine).dsn);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (dsn.host !== ours.host || dsn.pathname !== ours.pathname) {
    return new Response(null, { status: 403 });
  }

  let upstream: Response;
  try {
    upstream = await fetch(`https://${ours.host}/api/${projectId}/envelope/`, {
      method: "POST",
      headers: { "Content-Type": "application/x-sentry-envelope" },
      body: envelope,
    });
  } catch {
    // Sentry unreachable. Thrown, this became an error report of its own —
    // about failing to deliver an error report, sent to the same unreachable
    // host (THETA-APP-Q). The browser SDK drops the envelope on a 5xx.
    return new Response(null, { status: 502 });
  }
  // The status matters to the SDK: a 429 is how it learns to back off.
  return new Response(null, {
    status: upstream.status,
    headers: pick(upstream.headers, ["retry-after", "x-sentry-rate-limits"]),
  });
}

function pick(headers: Headers, names: string[]): Headers {
  const out = new Headers();
  for (const name of names) {
    const value = headers.get(name);
    if (value !== null) out.set(name, value);
  }
  return out;
}

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { DSN } = vi.hoisted(() => ({ DSN: "https://abc123@o111.ingest.de.sentry.io/222" }));

vi.mock("@/lib/sentry-shared", () => ({ SENTRY_DSN: DSN }));

import { POST } from "../route";

function envelope(dsn: string) {
  return `${JSON.stringify({ dsn, sent_at: "2026-09-24T00:00:00Z" })}\n{"type":"event"}\n{"message":"x"}`;
}

function request(body: string, headers: HeadersInit = {}) {
  return new Request("https://app.theta.dk/kanal", { method: "POST", body, headers });
}

describe("the Sentry tunnel", () => {
  const upstream = vi.fn();

  beforeEach(() => {
    upstream.mockReset().mockResolvedValue(new Response("{}", { status: 200 }));
    vi.stubGlobal("fetch", upstream);
  });
  afterEach(() => vi.unstubAllGlobals());

  it("forwards our own envelope to our project, and nothing of the member's request but the body", async () => {
    const body = envelope(DSN);
    const res = await POST(
      request(body, { cookie: "_t=SESSION", "x-forwarded-for": "203.0.113.9" }),
    );

    expect(res.status).toBe(200);
    const [url, init] = upstream.mock.calls[0];
    expect(url).toBe("https://o111.ingest.de.sentry.io/api/222/envelope/");
    expect(new TextDecoder().decode(init.body)).toBe(body);
    expect(init.headers).toEqual({ "Content-Type": "application/x-sentry-envelope" });
  });

  it("refuses an envelope for somebody else's project, so it is not a relay", async () => {
    const res = await POST(request(envelope("https://k@o999.ingest.us.sentry.io/1")));
    expect(res.status).toBe(403);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("refuses a body that is not an envelope", async () => {
    const res = await POST(request("not json"));
    expect(res.status).toBe(400);
    expect(upstream).not.toHaveBeenCalled();
  });

  it("answers 502 instead of throwing when Sentry cannot be reached", async () => {
    upstream.mockRejectedValue(new TypeError("fetch failed"));
    const res = await POST(request(envelope(DSN)));
    expect(res.status).toBe(502);
  });

  it("passes Sentry's rate limit back, so the SDK backs off", async () => {
    upstream.mockResolvedValue(
      new Response(null, { status: 429, headers: { "retry-after": "60", "set-cookie": "x=y" } }),
    );
    const res = await POST(request(envelope(DSN)));
    expect(res.status).toBe(429);
    expect(res.headers.get("retry-after")).toBe("60");
    expect(res.headers.get("set-cookie")).toBeNull();
  });
});

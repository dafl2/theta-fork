import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { setMuted } from "@/lib/api/messages";
import { isMuted } from "@/lib/conversationMute";

/** OSO-1640: the timed mute on the wire, and when the client counts one as over. */
let bodies: unknown[] = [];
const server = setupServer(
  http.patch("/api/v1/conversations/:id/participation", async ({ request }) => {
    bodies.push(await request.json());
    return HttpResponse.json({ data: {}, meta: { requestId: "r" } });
  }),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  bodies = [];
  vi.useRealTimers();
});
afterAll(() => server.close());

describe("setMuted", () => {
  it("sends the end for hours, none for until turned back on, and a plain unmute", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date("2026-11-30T10:00:00Z"));
    await setMuted(1, 24);
    await setMuted(1, null);
    await setMuted(1, false);
    expect(bodies).toEqual([
      { muted: true, mutedUntil: "2026-12-01T10:00:00.000Z" },
      { muted: true },
      { muted: false },
    ]);
  });
});

describe("isMuted", () => {
  const now = Date.parse("2026-11-30T10:00:00Z");
  it("is the mute in force: a past end is over, whatever `muted` still says", () => {
    expect(isMuted({ muted: true, mutedUntil: "2026-11-30T11:00:00Z" }, now)).toBe(true);
    expect(isMuted({ muted: true, mutedUntil: "2026-11-30T09:00:00Z" }, now)).toBe(false);
    expect(isMuted({ muted: true, mutedUntil: null }, now)).toBe(true);
    expect(isMuted({ muted: false, mutedUntil: null }, now)).toBe(false);
  });
});

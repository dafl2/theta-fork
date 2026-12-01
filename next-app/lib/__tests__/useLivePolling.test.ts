// @vitest-environment jsdom
import { describe, it, expect, afterEach, vi } from "vitest";
import { livePollOptions } from "../hooks/useLivePolling";

function setVisibility(state: DocumentVisibilityState) {
  vi.spyOn(document, "visibilityState", "get").mockReturnValue(state);
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe("livePollOptions", () => {
  it("polls every 1000ms by default while the tab is visible", () => {
    setVisibility("visible");
    expect(livePollOptions().refetchInterval()).toBe(1000);
  });

  it("returns false while the tab is hidden", () => {
    setVisibility("hidden");
    expect(livePollOptions().refetchInterval()).toBe(false);
  });

  it("honours a custom interval when visible", () => {
    setVisibility("visible");
    expect(livePollOptions({ intervalMs: 5_000 }).refetchInterval()).toBe(5000);
  });

  it("returns false when explicitly disabled, even if visible", () => {
    setVisibility("visible");
    expect(livePollOptions({ enabled: false }).refetchInterval()).toBe(false);
  });

  it("overrides the global 60s staleTime and does not poll in the background", () => {
    const opts = livePollOptions();
    expect(opts.staleTime).toBe(0);
    expect(opts.refetchIntervalInBackground).toBe(false);
    expect(opts.refetchOnWindowFocus).toBe(true);
  });
});

/**
 * THE SERVER'S CADENCE (D12). A pollable read passes `meta.pollAfterMs` as a
 * function, read at each tick: that is how THETA_POLL_AFTER_FLOOR_MS slows an
 * open post or thread under load without a client release.
 */
describe("livePollOptions with the server's cadence", () => {
  it("polls at whatever the last answer advertised", () => {
    setVisibility("visible");
    let advertised: number | null = 1_000;
    const opts = livePollOptions({ intervalMs: () => advertised });
    expect(opts.refetchInterval()).toBe(1000);
    advertised = 7_000;
    expect(opts.refetchInterval()).toBe(7000);
  });

  it("falls back to 1000ms before the server has answered", () => {
    setVisibility("visible");
    expect(livePollOptions({ intervalMs: () => null }).refetchInterval()).toBe(1000);
  });

  it("still stops in a hidden tab", () => {
    setVisibility("hidden");
    expect(livePollOptions({ intervalMs: () => 7_000 }).refetchInterval()).toBe(false);
  });
});

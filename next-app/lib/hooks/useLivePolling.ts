/**
 * Shared options for "live" views that must stay fresh at a 1-second cadence
 * while the tab is visible, and stop polling entirely while it is hidden.
 *
 * This is an OPTIONS FACTORY, not a hook, so it composes into both
 * `useQuery` and `useInfiniteQuery` (the group feed and the DM inbox are
 * infinite queries). Always spread it LAST in the query config so nothing
 * silently clobbers `staleTime`.
 *
 * `staleTime: 0` is mandatory, not cosmetic: lib/query-client.ts sets a 60s
 * global staleTime. `refetchInterval` fires regardless of staleness, but
 * refetchOnMount / refetchOnWindowFocus / refetchOnReconnect are ALL gated on
 * it — so a tab that was hidden (where the interval returned false and
 * stopped) would get no refetch on focus while its cache entry is under 60s
 * old. Do not fix that by lowering the global default; other queries rely on
 * it.
 *
 * Note also that `refetchIntervalInBackground: false` alone does NOT pause a
 * backgrounded tab in TanStack v5 — only the `document.visibilityState` check
 * inside the function-form interval does. Both must stay together. The
 * function is re-evaluated after each fetch settles, so hiding a tab stops
 * polling at the NEXT tick (at most one extra request).
 *
 * Opt-in per query. Never make this a global default.
 */
interface LivePollOptions {
  /**
   * Poll cadence in ms while the tab is visible. Default 1000.
   *
   * A FUNCTION is the server's cadence (D12): `meta.pollAfterMs` from the last
   * answer, read at each tick, `null` until there has been one. Pass it rather
   * than a number wherever the read is pollable — the server is how the
   * cadence changes without a client release, and `THETA_POLL_AFTER_FLOOR_MS`
   * is how an operator slows every screen at once under load; a number here
   * opts this query out of both.
   */
  intervalMs?: number | (() => number | null);
  /** Set false to suspend polling entirely. Default true. */
  enabled?: boolean;
}

/** The cadence until the server has named one (§1.10's fastest, 1 s). */
const FALLBACK_POLL_MS = 1_000;

export function livePollOptions({
  intervalMs = FALLBACK_POLL_MS,
  enabled = true,
}: LivePollOptions = {}) {
  return {
    refetchInterval: () =>
      enabled &&
      typeof document !== "undefined" &&
      document.visibilityState !== "hidden"
        ? typeof intervalMs === "function"
          ? (intervalMs() ?? FALLBACK_POLL_MS)
          : intervalMs
        : (false as const),
    refetchIntervalInBackground: false,
    refetchOnWindowFocus: true,
    staleTime: 0,
    gcTime: 5 * 60 * 1000,
  } as const;
}

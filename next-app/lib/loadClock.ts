/**
 * ONE CLOCK PER TAP (2026-10-21). Nielsen's response-time limit: under a
 * second the reader keeps their train of thought and needs no sign that
 * something is loading, so nothing is drawn; a loader that shows and goes in
 * a moment only blinks. From a second on, one loader — and once it is up, it
 * stays at least half a second, so a page that comes at 1.05 s does not flash
 * it.
 *
 * A tap can pass through several loading steps on its way (the click, the
 * route's own boundary, the page's data). They all count from the tap, so the
 * loader comes once, at one second, whichever step it is drawn by.
 */

/** How long a load may take before the reader is shown that it is still going. */
export const LOADER_AFTER_MS = 1000;
/** Once the loader is up, it stays at least this long. */
export const LOADER_MIN_MS = 500;
/** A tap older than this is not what anything is still waiting for. */
const TAP_WINDOW_MS = 15_000;
/** Content that comes within this of its tap was there at once (a page seen before): no fade. */
const INSTANT_MS = 100;
/** The parts of one page arrive together: a tap still counts this long after the first of them. */
const ARRIVAL_MS = 200;

let tappedAt: number | null = null;
/** When the first content of the current tap's page arrived. */
let arrivedAt: number | null = null;
/** When the loader came up for the current wait, while one is (or just was) on screen. */
let loaderSince: number | null = null;
/** When the last loader left the screen — a step handing over to the next one. */
let loaderLeftAt = 0;
/** Loaders on screen now (a page and a box beside it can each have one). */
let loadersUp = 0;
/** The current wait has had its loader on screen, and its content has not come yet. */
let waitShowing = false;

/** A link or tab was taken: the reader starts waiting now. */
export function markTap(now = Date.now()) {
  tappedAt = now;
  arrivedAt = null;
  loaderSince = null;
  waitShowing = false;
}

/**
 * When the wait that something mounting now belongs to began. In the Native
 * app, the first page of a web view counts from when the app opened it
 * (`__thetaWaitStart`, set by the app's bootstrap script), so the app's own
 * loader over the view and the page's loader are one.
 */
export function waitStartedAt(now = Date.now()): number {
  if (tappedAt === null && typeof window !== "undefined") {
    const shell = (window as { __thetaWaitStart?: number }).__thetaWaitStart;
    if (typeof shell === "number") tappedAt = shell;
  }
  if (tappedAt === null || now - tappedAt >= TAP_WINDOW_MS) return now;
  if (arrivedAt !== null && now - arrivedAt > ARRIVAL_MS) return now;
  return tappedAt;
}

export function noteLoaderShown(now = Date.now()) {
  // A loader coming up with none on screen, and none a moment ago, is a new wait's.
  if (loadersUp === 0 && now - loaderLeftAt > INSTANT_MS) loaderSince = now;
  loaderSince ??= now;
  loadersUp += 1;
  waitShowing = true;
}

export function noteLoaderGone(now = Date.now()) {
  loadersUp = Math.max(0, loadersUp - 1);
  if (loadersUp === 0) loaderLeftAt = now;
}

/** How long after a loader left one mounting still takes over from it, when its content has not come. */
const HANDOVER_MS = 3000;

/**
 * Whether a loader coming now takes over from one the reader has already
 * seen for this wait — the route's loader handing over to the page's — and so
 * is simply there, however the wait's clock stands (2026-10-23): one is on
 * screen, or was a moment ago and the content it stood for has not come.
 * Parts of the page arriving in between, a step that drew nothing for a
 * moment, or a tap past its window do not make the reader wait a second time
 * for the same thing.
 */
export function loaderHandingOver(now = Date.now()): boolean {
  return loadersUp > 0 || (waitShowing && now - loaderLeftAt <= HANDOVER_MS);
}

/** Content a loader stood for is on screen: the next loader is a new wait's. */
export function noteContentShown() {
  waitShowing = false;
}

/**
 * Until when content that is ready must still wait behind the loader: half a
 * second from when it came up, if it is up now or was a moment ago (the step
 * before handed over). 0 when nothing is to wait for.
 */
export function holdUntil(loaderUp: boolean, now = Date.now()): number {
  if (loaderSince === null) return 0;
  if (!loaderUp && now - loaderLeftAt > INSTANT_MS) return 0;
  const until = loaderSince + LOADER_MIN_MS;
  return until > now ? until : 0;
}

/**
 * Content came. The rest of its page, arriving with it, still counts from the
 * tap; anything later (a dialog opened, a box that mounts on a click) waits
 * from when it starts.
 */
export function noteArrived(now = Date.now()) {
  if (arrivedAt === null) arrivedAt = now;
}

/**
 * Whether content arriving now came after a wait the reader saw, so it fades
 * in: one that took a moment since its tap — or, however long ago the tap
 * was, one taking the place of a loader on screen (a slow page, past the
 * tap's window).
 */
export function arrivedAfterWait(mountedAt: number, now = Date.now()): boolean {
  if (loadersUp > 0) return true;
  if (now - loaderLeftAt <= INSTANT_MS) return true;
  return now - waitStartedAt(mountedAt) > INSTANT_MS;
}

/** For tests. */
export function resetLoadClock() {
  tappedAt = null;
  arrivedAt = null;
  loaderSince = null;
  loaderLeftAt = 0;
  loadersUp = 0;
  waitShowing = false;
}

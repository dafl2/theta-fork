/**
 * ============================================================================
 * WHERE THE READER WAS ON EACH PAGE, FOR THE BROWSER'S BACK (OSO-646, OSO-1239)
 * ============================================================================
 *
 * `RouteHistory` turns the browser's own scroll memory off
 * (`history.scrollRestoration = "manual"`), because on top of the router's it
 * landed readers mid-feed on a fresh click of the logo. Nothing took its place,
 * so stepping back from a post to a group's feed, or from a group to Udforsk
 * grupper, landed at the top of a list the reader had scrolled far down.
 *
 * This is the replacement, and it is small on purpose: the last scroll offset
 * seen at each address (path and query, so /grupper?q=strik is its own), kept
 * in memory for this document, and put back when the reader steps back or
 * forward to that address. A reload or a new tab starts at the top, as a fresh
 * page should.
 *
 * THE PAGE IS NOT TALL ENOUGH YET when it lands: a group's feed shows its
 * loader first, and a list draws the pages it still has cached a moment later.
 * So the offset is put back once the page has grown to hold it, trying each
 * frame for a few seconds. Scrolling as far as the page allows on the way
 * also reaches a list's "load more" sentinel, so a list whose later pages were
 * dropped from the cache fetches them again until the offset fits. The reader
 * scrolling, tapping, typing or dragging the scrollbar ends it at once: their
 * hand wins. A page left at the top, or not seen before, opens at the top.
 */

const positions = new Map<string, number>();
/** A step back has started: the page it leaves and the one it lands on are
 *  both mid-change, so an offset seen now belongs to neither. */
let pausedUntil = 0;
let restoring = false;
/** A link's page is on its way (`holdScrollMemory`). */
let held = false;

const RESTORE_FOR_MS = 5000;

function here(): string {
  return window.location.pathname + window.location.search;
}

/** Note where the reader is on this page. Called on every scroll. */
export function rememberScroll(): void {
  if (restoring || performance.now() < pausedUntil || held) return;
  positions.set(here(), window.scrollY);
}

/**
 * A link to another page was taken. Until it lands the page waits hidden
 * behind a short placeholder (`NavigationPending`), and the browser clamps the
 * offset to fit it, under this page's address. That is not where the reader
 * was, so nothing is noted for this address until a page lands.
 */
export function holdScrollMemory(): void {
  held = true;
}

/** A page landed, a step back cut the link short, or the link gave up. */
export function releaseScrollMemory(): void {
  held = false;
}

/** A `popstate`: hold what is remembered until the page it lands on is restored. */
export function pauseScrollMemory(): void {
  pausedUntil = performance.now() + 1000;
}

/**
 * Put the reader back where they were on this page, once it is tall enough.
 * Returns a cancel, for a page left again before it finished.
 */
export function restoreScroll(): () => void {
  pausedUntil = 0;
  const y = positions.get(here()) ?? 0;
  // Left at the top, or never seen in this document: the top, not wherever
  // the page stepped back from was scrolled to.
  if (y <= 0) {
    window.scrollTo(0, 0);
    return () => {};
  }
  restoring = true;
  const deadline = performance.now() + RESTORE_FOR_MS;
  let frame = 0;
  let placed = -1;
  const stop = () => {
    restoring = false;
    cancelAnimationFrame(frame);
    for (const type of USER_INPUT) window.removeEventListener(type, handOver, true);
    window.removeEventListener("scrollend", onScrollEnd, true);
  };
  // The reader took over (a wheel, a tap, a scrollbar dragged): stop, and note
  // where they are now, since their scrolls so far went unrecorded.
  function handOver() {
    stop();
    rememberScroll();
  }
  // A scroll that ended somewhere other than where this put the page was the
  // reader's (a scrollbar drag sends no input event in every browser).
  function onScrollEnd() {
    if (Math.abs(window.scrollY - placed) > 1) handOver();
  }
  for (const type of USER_INPUT) window.addEventListener(type, handOver, { capture: true, passive: true });
  window.addEventListener("scrollend", onScrollEnd, { capture: true, passive: true });
  const step = () => {
    const room = document.documentElement.scrollHeight - window.innerHeight;
    placed = Math.min(y, Math.max(room, 0));
    window.scrollTo(0, placed);
    if (room >= y || performance.now() > deadline) stop();
    else frame = requestAnimationFrame(step);
  };
  step();
  return stop;
}

const USER_INPUT = ["wheel", "touchstart", "keydown", "mousedown", "pointerdown"] as const;

/** Test seam. */
export function __resetScrollMemory(): void {
  positions.clear();
  pausedUntil = 0;
  restoring = false;
  held = false;
}

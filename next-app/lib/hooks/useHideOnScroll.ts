"use client";

import { useEffect, useState } from "react";

/** Scrolling this far in one direction flips the header; less is jitter. */
const FLIP_DISTANCE = 8;
/**
 * A change in the window's height bigger than this is not the address bar
 * (~56px) but the keyboard or a pinch-zoom, and moves nothing.
 */
const MAX_BAR_STEP = 160;

/**
 * THE HEADER GETS OUT OF THE WAY INSIDE THE NATIVE APP (OSO-747).
 *
 * In the app the screen is short on both ends — the native dock covers the
 * bottom — so the sticky header slides away while the reader scrolls down and
 * comes back the moment they scroll up, the way a native feed behaves (the
 * Expo shell marks the page with `data-native-shell`, before hydration). In a
 * phone's browser it goes and comes with the address bar; on a computer it
 * stays put.
 *
 * `pinned` keeps it shown — while one of its own menus is open, hiding it
 * would take the menu with it. `resetKey` (the pathname) shows it again on
 * navigation, so a new page never opens with its header missing.
 *
 * Returns whether the header should be hidden right now.
 */
export function useHideOnScroll(
  headerHeight: number,
  { pinned, resetKey }: { pinned: boolean; resetKey: string },
): boolean {
  const [hidden, setHidden] = useState(false);

  // A new page shows the header: adjusted during render, React's pattern for
  // resetting state when a key changes. The effect below re-runs on the same
  // key and starts its own tracking from scratch.
  const [shownFor, setShownFor] = useState(resetKey);
  if (shownFor !== resetKey) {
    setShownFor(resetKey);
    setHidden(false);
  }

  useEffect(() => {
    /**
     * IN THE APP, AND IN A PHONE'S BROWSER — ONE RULE FOR BOTH. The header is
     * fully shown or fully hidden, never in between: it flips once the scroll
     * has gone far enough in one direction, and only the flip is animated, so
     * a finger held mid-scroll cannot leave it half out (the address bar
     * cannot be held half out either). On a computer it stays.
     */
    const native = document.documentElement.hasAttribute("data-native-shell");
    const wide =
      typeof window.matchMedia === "function" ? window.matchMedia("(min-width: 64rem)") : null;
    if (!native && !wide) return;

    /**
     * IN A PHONE'S BROWSER THE HEADER GOES AND COMES WITH THE ADDRESS BAR —
     * exactly, not by a rule of its own. Its own rule (flip after 8px) and the
     * browser's never agreed: the header left before the bar, came back as
     * the bar left, and left again. The page cannot ask the browser where its
     * bar is, but it sees what the bar does: going, it makes the window
     * taller; coming back, shorter. So the header follows that, and only that
     * — and is always shown at the top of the page.
     */
    if (!native) {
      let isHidden = false;
      let lastHeight = window.innerHeight;
      const follow = () => {
        const height = window.innerHeight;
        const step = height - lastHeight;
        lastHeight = height;
        if (wide?.matches || window.scrollY <= headerHeight) isHidden = false;
        else if (step > 0 && step < MAX_BAR_STEP) isHidden = true;
        else if (step < 0 && step > -MAX_BAR_STEP) isHidden = false;
        setHidden(isHidden);
      };
      const vv = window.visualViewport;
      window.addEventListener("resize", follow);
      window.addEventListener("scroll", follow, { passive: true });
      vv?.addEventListener("resize", follow);
      return () => {
        window.removeEventListener("resize", follow);
        window.removeEventListener("scroll", follow);
        vv?.removeEventListener("resize", follow);
      };
    }

    // The furthest point reached in the current direction: the lowest while
    // shown, the deepest while hidden. Measuring from there rather than from
    // the previous event is what lets slow scrolling add up, and what makes
    // "scroll up a little" work after a long scroll down.
    // INSIDE THE APP — no address bar to follow — by the scroll itself.
    let isHidden = false;
    let anchor = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      if (y <= headerHeight) {
        isHidden = false;
        anchor = y;
      } else if (isHidden) {
        anchor = Math.max(anchor, y);
        if (anchor - y > FLIP_DISTANCE) {
          isHidden = false;
          anchor = y;
        }
      } else {
        anchor = Math.min(anchor, y);
        if (y - anchor > FLIP_DISTANCE) {
          isHidden = true;
          anchor = y;
        }
      }
      setHidden(isHidden);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [headerHeight, resetKey]);

  return hidden && !pinned;
}

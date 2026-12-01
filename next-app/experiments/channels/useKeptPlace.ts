"use client";

import { useEffect, useLayoutEffect, useRef } from "react";

/** Closer to the bottom than this is "at the newest" — nothing to keep (useNewPosts' measure). */
const NEAR_BOTTOM_PX = 120;

/** slug → scrollTop the reader left the channel at; this tab only, gone on reload. */
const places = new Map<string, number>();

/**
 * A channel keeps the reader's place (OSO-855): scroll up, switch to another
 * group, come back — by the sidebar or Back — and the stream is where it was,
 * as in Slack. Without it every visit opened at the bottom again.
 *
 * Only when the posts come from the cache, i.e. are already drawn when the
 * box appears: a fresh read has only the newest page, so the old offset would
 * point at the wrong posts. A "Nye" line still scrolls to itself afterwards
 * (`useNewSince`).
 */
export function useKeptPlace(slug: string, box: HTMLElement | null, hasRows: boolean) {
  const tried = useRef(false);
  useLayoutEffect(() => {
    if (!box || tried.current) return;
    tried.current = true;
    const saved = places.get(slug);
    if (saved !== undefined && hasRows) scrollBoxTo(box, saved);
  }, [box, slug, hasRows]);

  useEffect(() => {
    if (!box) return;
    // Read on scroll: by the time the cleanup runs the box may be detached.
    let top = box.scrollTop;
    const onScroll = () => {
      top = box.scrollTop;
    };
    box.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      box.removeEventListener("scroll", onScroll);
      // `column-reverse`: 0 at the bottom, negative above it.
      if (Math.abs(top) < NEAR_BOTTOM_PX) places.delete(slug);
      else places.set(slug, top);
    };
  }, [box, slug]);
}

/** Outside the hook: the React compiler's lint forbids writing to a hook argument. */
function scrollBoxTo(box: HTMLElement, top: number) {
  box.scrollTop = top;
}

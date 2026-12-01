"use client";

import { useLayoutEffect } from "react";

/**
 * Opens the page at the top, before paint. A link with a fragment
 * (`#kommentar-…`, `#opslag-…`) makes the router look for that element instead
 * of scrolling to the top — and a post that is gone has no such element, so
 * nothing scrolled at all and the page opened at the previous page's position,
 * its "findes ikke" card and way back above the fold.
 */
export function ScrollToTopOnMount() {
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  return null;
}

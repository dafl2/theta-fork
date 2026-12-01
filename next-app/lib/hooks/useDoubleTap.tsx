"use client";

import { useEffect, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import { tapSplitter } from "@/lib/doubleTap";

/**
 * A tap on one of these does its own thing, at once — a link, "Vis mere", a
 * player's controls, a field. It is never counted towards a double-tap.
 */
const OWN_TAP =
  "a, button, input, select, textarea, label, summary, video, audio, iframe, [role='button'], [contenteditable]:not([contenteditable='false'])";

/**
 * A DOUBLE TAP OPENS THE REACTION BAR on a post, a comment or a message — and
 * on their pictures (Thea, 2026-11-22; it used to give ❤️, OSO-928). The bar
 * is the same the item's Reagér opens, so a double tap is a shortcut and
 * never the only way.
 *
 * TOUCH ONLY. A mouse's double-click selects a word, and keeps doing so: the
 * pointer type is read off the `pointerdown` before each click, and anything
 * but a finger goes straight through. The app's WebView is touch too.
 *
 * Spread `bind` on the element whose empty space takes the double tap. Pass a
 * picture's click through `later`: on touch it opens once the double-tap
 * window has passed (a second tap opens the bar instead), and at once for a
 * mouse or when there is no bar to open.
 */
export function useDoubleTap(enabled: boolean, onDouble: () => void, onSingleTap?: () => void) {
  const [splitter] = useState(() => tapSplitter());
  useEffect(() => () => splitter.cancel(), [splitter]);
  /** The last `pointerdown` was a finger. */
  const touch = useRef(false);

  const tap = (single?: () => void) => {
    const finger = touch.current;
    touch.current = false;
    if (!finger || !enabled) return single?.();
    if (!splitter.tap(single)) return;
    // A browser that selected the word under the second tap would leave
    // handles on screen for a gesture that meant something else.
    window.getSelection()?.removeAllRanges();
    onDouble();
  };

  return {
    bind: {
      onPointerDown: (e: PointerEvent<HTMLElement>) => {
        touch.current = e.pointerType === "touch";
      },
      onClick: (e: MouseEvent<HTMLElement>) => {
        const own = (e.target as Element).closest(OWN_TAP);
        if (own && e.currentTarget.contains(own)) touch.current = false;
        // A finger's single tap may mean something of its own (a message's time); a mouse's never.
        else tap(touch.current ? onSingleTap : undefined);
      },
    },
    later:
      <A extends unknown[]>(open: (...args: A) => void) =>
      (...args: A) =>
        tap(() => open(...args)),
  };
}

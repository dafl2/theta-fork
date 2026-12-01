import { useEffect, useRef, useState } from "react";
import type { GestureResponderEvent } from "react-native";

import { tapSplitter } from "../../../next-app/lib/doubleTap";

/**
 * DOUBLE-TAP on a post, a comment, a message or one of their pictures: the
 * reaction bar, as Reagér opens it (Thea, 2026-11-22; it gave ❤️ before,
 * OSO-928/OSO-987). The bar is where any reaction is picked, so a double tap
 * no longer chooses one for the reader. Nothing for a reader who may not
 * react: a double tap is too easy to do by accident to answer with an alert.
 *
 * Either:
 *  - `press(single)` as a Pressable's `onPress`: a second tap inside the
 *    window is the double tap, and a lone tap's `single` (open the post, the
 *    lightbox) waits out the window — or runs at once when there is no
 *    double tap to wait for. A link inside the Pressable is its own
 *    responder, so it never reaches this and stays instant.
 *  - `fire(at)` for a gesture that already tells taps apart itself.
 * `onDouble` gets where the second tap was (window coordinates), so the bar
 * opens at the finger, as a hold opens it.
 */
export type Finger = { pageX: number; pageY: number };

export function useDoubleTap(canReact: boolean, onDouble: (at: Finger) => void) {
  const [splitter] = useState(() => tapSplitter());
  useEffect(() => () => splitter.cancel(), [splitter]);
  const latest = useRef(onDouble);
  latest.current = onDouble;
  const fire = (at: Finger) => {
    if (canReact) latest.current(at);
  };
  return {
    fire,
    press: (single?: () => void) => (e: GestureResponderEvent) => {
      if (!canReact) return single?.();
      const { pageX, pageY } = e.nativeEvent;
      if (splitter.tap(single)) fire({ pageX, pageY });
    },
  };
}

/**
 * A TAP THAT A DOUBLE TAP CALLS OFF (Thea, 2026-11-24: "a double tap on post
 * or comment should do nothing"). `tap(single)` as a Pressable's `onPress`: a
 * lone tap runs `single` once the double-tap window has passed; a second tap
 * inside it cancels the first, and nothing happens at all.
 */
export function useSingleTap() {
  const [splitter] = useState(() => tapSplitter());
  useEffect(() => () => splitter.cancel(), [splitter]);
  return (single: () => void) => () => {
    splitter.tap(single);
  };
}

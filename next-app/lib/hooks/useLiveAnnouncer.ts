import { useCallback, useEffect, useRef } from "react";
import { liveThrottle } from "@/lib/liveThrottle";

/**
 * A POLITE LIVE REGION THAT SPEAKS AT MOST EVERY `gapMs` (OSO-642).
 *
 * Put `ref` on an always-mounted, empty `sr-only` element with
 * `role="status"`: a region that mounts together with its first words is not
 * announced. `announce` writes the words now, or, inside the gap since the
 * last one, once the gap is over; a later call in the meantime replaces the
 * words (`liveThrottle`). A function is called only when the words are
 * written, so a caller can add up what arrived during the gap.
 *
 * The text is written straight to the element, not through state: nothing
 * else on the page reads it.
 */
export function useLiveAnnouncer(gapMs = 5000) {
  const ref = useRef<HTMLDivElement>(null);
  const throttle = useRef<ReturnType<typeof liveThrottle> | null>(null);
  useEffect(() => () => throttle.current?.stop(), []);
  // Made at the first announcement, so one from any effect is heard, a
  // child's that runs before this hook's own included.
  const announce = useCallback(
    (words: string | (() => string)) => {
      throttle.current ??= liveThrottle((text) => {
        const el = ref.current;
        if (!el) return;
        // The same words again would change nothing a screen reader hears.
        el.textContent = el.textContent === text ? `${text} ` : text;
      }, gapMs);
      throttle.current.say(words);
    },
    [gapMs],
  );
  return { ref, announce };
}

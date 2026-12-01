/**
 * AT MOST ONE ANNOUNCEMENT EVERY `gapMs` (OSO-642, OSO-1339): the rule behind
 * the web's `useLiveAnnouncer` and Native's `useAnnounceArrivals`, in one
 * place. `say` speaks now, or, inside the gap since the last time, once the
 * gap is over; a later call meanwhile replaces the words. A function is only
 * called when the words are spoken, so a caller can add up what arrived.
 */
export function liveThrottle(speak: (text: string) => void, gapMs = 5000) {
  let pending: string | (() => string) | null = null;
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  const flush = () => {
    timer = null;
    const next = pending;
    pending = null;
    last = Date.now();
    if (next == null) return;
    speak(typeof next === "function" ? next() : next);
  };
  return {
    say(words: string | (() => string)) {
      pending = words;
      if (timer) return;
      const wait = last + gapMs - Date.now();
      if (wait <= 0) flush();
      else timer = setTimeout(flush, wait);
    },
    stop() {
      if (timer) clearTimeout(timer);
      timer = null;
      pending = null;
    },
  };
}

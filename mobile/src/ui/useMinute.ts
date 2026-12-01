import { useEffect, useState } from "react";

/**
 * The clock the sections and relative times read, ticking each minute while
 * the list is on screen and caught up when it comes back — an unchanged poll
 * keeps the same data, so nothing else would move "I dag" past midnight.
 * Notifikationer's and Beskeder's lists.
 */
export function useMinute(focused: boolean): number {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    if (!focused) return;
    // A new `now` re-draws every row: on coming back to the tab, only once its
    // switch has played (the dock's slide is 300 ms), not in the same frames.
    // Kept within the same minute, so a quick there-and-back re-draws nothing.
    const tick = () => setNow((was) => (sameMinute(was, Date.now()) ? was : Date.now()));
    const catchUp = setTimeout(tick, 350);
    const timer = setInterval(tick, 60_000);
    return () => {
      clearTimeout(catchUp);
      clearInterval(timer);
    };
  }, [focused]);
  return now;
}

const sameMinute = (a: number, b: number) => Math.floor(a / 60_000) === Math.floor(b / 60_000);

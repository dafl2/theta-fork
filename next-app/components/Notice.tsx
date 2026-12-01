"use client";

import { useEffect, useState } from "react";
import { NOTICE_MS } from "@/lib/notice";

/** "Sendt til Anna" for a moment, and the reader stays where they are. */
export function useNotice() {
  const [notice, setNotice] = useState<string | null>(null);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(null), NOTICE_MS);
    return () => clearTimeout(timer);
  }, [notice]);
  return [notice, setNotice] as const;
}

/**
 * The live region is there before the confirmation is, so it is read out: one
 * inserted together with its text often is not.
 *
 * OUT OF THE FLOW (`absolute`, no size): it sits beside the button that sends
 * — in a row of buttons, as the group header's share button — and an empty
 * flex item still takes the row's gap. The confirmation itself is `fixed`.
 */
export function Notice({ notice }: { notice: string | null }) {
  return (
    <div role="status" aria-live="polite" className="absolute">
      {notice && (
        // `w-max` capped at the screen: a long sentence (the reaction cap's)
        // wraps at the edge, not at half the viewport `left-1/2` leaves it.
        <span className="fixed bottom-6 native:bottom-[calc(var(--native-dock-space)+1.5rem)] left-1/2 -translate-x-1/2 z-50 w-max max-w-[calc(100vw-2rem)] text-center rounded-2xl bg-foreground text-background px-4 py-2 text-sm font-medium shadow-lg">
          {notice}
        </span>
      )}
    </div>
  );
}

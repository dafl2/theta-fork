import { useEffect, useState } from "react";

// Keeps a panel mounted for `exitMs` after `open` turns false, so it can play a
// closing animation instead of vanishing. `closing` is true during that window:
// the caller swaps to its exit animation and should make the panel inert, since
// it is on its way out and must not take clicks, focus or screen-reader reads.
export function usePresence(open: boolean, exitMs: number) {
  const [mounted, setMounted] = useState(open);

  // Mount in the same render that opens it — an effect would paint one frame
  // of nothing first.
  if (open && !mounted) setMounted(true);

  useEffect(() => {
    if (open || !mounted) return;
    const timer = setTimeout(() => setMounted(false), exitMs);
    return () => clearTimeout(timer);
  }, [open, mounted, exitMs]);

  return { mounted: open || mounted, closing: mounted && !open };
}

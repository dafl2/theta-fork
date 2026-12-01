/**
 * HOW MUCH WIDER EVERY TAB GETS, so a row with more tabs than room never ends
 * on a gap: the row's right edge cuts a tab near its middle, under the fade,
 * and the cut tab says "there is more this way" (Thea, 2026-10-08: "if some
 * tabs fit perfectly into view … the user won't know that more tabs are being
 * hidden"). Room added to both sides of every tab alike, so the row stays even.
 *
 * `natural` are the tabs' widths without it, `gap` the room between tabs,
 * `view` the row's visible width. 0 when everything fits. The same rule as the
 * app's (mobile src/ui/tabPeek.ts).
 */
export function tabPeek(natural: number[], gap: number, view: number, max = 10): number {
  const total = natural.reduce((sum, w) => sum + w, 0) + gap * (natural.length - 1);
  if (!view || natural.length < 2 || total <= view) return 0;
  let best = 0;
  let bestMiss = Infinity;
  for (let extra = 0; extra <= max; extra += 0.5) {
    let x = 0;
    for (const w0 of natural) {
      const w = w0 + 2 * extra;
      if (x + w > view) {
        // The share of the cut tab in sight; a gap at the edge counts as none.
        const seen = Math.max(0, (view - x) / w);
        const miss = Math.abs(seen - 0.5);
        if (seen >= 0.35 && seen <= 0.65) return extra;
        if (miss < bestMiss) [best, bestMiss] = [extra, miss];
        break;
      }
      x += w + gap;
    }
  }
  return best;
}

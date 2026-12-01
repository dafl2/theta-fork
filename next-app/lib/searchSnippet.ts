/**
 * A search hit's snippet (OSO-499) as the runs a row draws: plain text, with
 * the words that matched marked. The server sends text plus ranges, never
 * markup, so both clients draw it as text nodes — this file is shared with
 * the app (mobile/src/search), which is why it imports nothing.
 *
 * Ranges are UTF-16 offsets, end exclusive. Overlapping or out-of-bounds ones
 * are clipped rather than trusted, so a bad range costs a highlight, never the
 * text.
 */
export type SnippetRun = { text: string; hit: boolean };

export function snippetRuns(snippet: {
  text: string;
  highlights: { start: number; end: number }[];
}): SnippetRun[] {
  const { text } = snippet;
  const runs: SnippetRun[] = [];
  let at = 0;
  for (const h of [...snippet.highlights].sort((a, b) => a.start - b.start)) {
    const start = Math.max(h.start, at);
    const end = Math.min(h.end, text.length);
    if (end <= start) continue;
    if (start > at) runs.push({ text: text.slice(at, start), hit: false });
    runs.push({ text: text.slice(start, end), hit: true });
    at = end;
  }
  if (at < text.length) runs.push({ text: text.slice(at), hit: false });
  return runs;
}

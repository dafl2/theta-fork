/**
 * A click that opens its link somewhere else — a new tab or window (Cmd,
 * Ctrl, Shift, the middle button) or a download (Alt): this page stays as it
 * is, so nothing here may act as if the reader went.
 */
export function opensElsewhere(e: { button: number; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }) {
  return e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey;
}

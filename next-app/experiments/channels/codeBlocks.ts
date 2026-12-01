/**
 * A fenced code block in a channel message or reply: a grey bordered box that
 * scrolls sideways on its own, as in Slack. The cooked `<pre>` is otherwise
 * bare `white-space: pre`, and one long line made the whole stream pan off a
 * phone's screen. Set on the scrolling box around the rows; a dialog opened
 * from a row renders inside that box (Dialog has no portal), and its own
 * `<pre>` — a bot's transcript — keeps its own look. Written out in full:
 * Tailwind only generates the classes it finds whole in the source.
 */
export const CODE_BLOCKS =
  "[&_pre:not([role=dialog]_pre)]:max-w-full [&_pre:not([role=dialog]_pre)]:overflow-x-auto [&_pre:not([role=dialog]_pre)]:rounded-md [&_pre:not([role=dialog]_pre)]:border [&_pre:not([role=dialog]_pre)]:border-border [&_pre:not([role=dialog]_pre)]:bg-surface-2 [&_pre:not([role=dialog]_pre)]:px-3 [&_pre:not([role=dialog]_pre)]:py-2 [&_pre:not([role=dialog]_pre)]:text-sm";

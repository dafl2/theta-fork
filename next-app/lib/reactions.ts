// Relative imports: the native app imports this file, and it has no `@/` alias.

export const REACTION_EMOJI: Record<string, string> = {
  like: "\uD83D\uDC4D",
  love: "\u2764\uFE0F",
  haha: "\uD83D\uDE02",
  wow: "\uD83D\uDE2E",
  sad: "\uD83D\uDE22",
  angry: "\uD83D\uDE21",
};

/**
 * THE QUICK BAR SHOWS WHAT YOU PICKED. A reaction the reader already has on the
 * item but that is not among the bar's six (a rare emoji, a group's own one)
 * goes FIRST, and the bar stays the same length — so reopening it on a comment
 * you gave :spade: shows :spade:, marked, instead of six others.
 *
 * ONE such extra, the last in `selected`: since OSO-1242 a reader may hold many
 * emojis on a post, the pills already show (and take back) every one, and a
 * bar made only of those left no 👍 to add. Shared by the web picker and the
 * app's long-press bar.
 */
export function withSelected<T extends { emoji: string; url: string | null }>(
  bar: readonly T[],
  selected: readonly T[],
): T[] {
  const missing = selected.filter((s) => !bar.some((b) => b.emoji === s.emoji)).slice(-1);
  return [...missing, ...bar].slice(0, bar.length);
}

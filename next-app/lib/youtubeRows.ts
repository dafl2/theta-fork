/**
 * SEVERAL YOUTUBE LINKS IN ONE POST: ONE PLAYER AND A LIST OF ROWS (OSO-1520)
 *
 * A post sharing three songs was three full-size players, three screens tall.
 * Now the first link is the player and the others are compact rows; a tap on a
 * row plays that video in the same player. One link is one player, as before.
 *
 * The list: until the reader picks a row it holds every video but the first,
 * which is in the player. Once a row is picked it holds EVERY video, the first
 * at the top again, so each one stays a tap away, and the one in the player is
 * marked. It never shrinks back, so a row cannot vanish under the finger.
 *
 * At most `YOUTUBE_ROWS_FOLD` rows show; the rest wait behind "Vis N mere".
 * Once a row is picked the fold is one row deeper, for the first video's row
 * on top: every row that showed before the pick still shows after it, and
 * nothing ever folds away again.
 *
 * Pure and dependency-free: the app imports this file as it is
 * (`mobile/src/post/Media.tsx`), and `mobile/scripts/check-youtube-rows.cjs`
 * asserts it.
 */

export const YOUTUBE_ROWS_FOLD = 5;

export interface YouTubeRows {
  /** The video in the one player. */
  player: string;
  /** Whether the reader picked it from the rows: then it starts playing. */
  chosen: boolean;
  /** The rows to draw, in the body's order; `playing` is the one in the player,
   *  `position` its place among the body's videos (1-based, for the row's name). */
  rows: Array<{ id: string; playing: boolean; position: number }>;
  /** How many distinct videos the body has. */
  total: number;
  /** How many rows wait behind "Vis N mere"; 0 for none. */
  more: number;
}

/**
 * @param ids      the body's YouTube video ids, in order (duplicates are dropped)
 * @param picked   the id of the row the reader tapped last, or null
 * @param expanded whether "Vis N mere" was pressed
 */
export function youtubeRows(ids: readonly string[], picked: string | null, expanded: boolean): YouTubeRows {
  const all = [...new Set(ids)];
  // A pick the body no longer has (edited away) counts as no pick.
  const chosen = picked !== null && all.includes(picked);
  const player = chosen ? picked : all[0];
  const list = all.length < 2 ? [] : chosen ? all : all.slice(1);
  const fold = YOUTUBE_ROWS_FOLD + (chosen ? 1 : 0);
  const shown = expanded ? list.length : Math.min(list.length, fold);
  return {
    player,
    chosen,
    rows: list.slice(0, shown).map((id) => ({ id, playing: chosen && id === player, position: all.indexOf(id) + 1 })),
    total: all.length,
    more: list.length - shown,
  };
}

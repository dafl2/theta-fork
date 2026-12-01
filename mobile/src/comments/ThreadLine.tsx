import type { ReactNode } from "react";
import { StyleSheet, View } from "react-native";

import type { Theme } from "../ui/theme";
import type { ThreadRow } from "./visibility";

/**
 * HOW A REPLY SITS UNDER ITS COMMENT (OSO-954). The web indents a reply
 * `ml-10` with the same avatar as its comment; on a phone that left a reply's
 * text a column much narrower than its parent's. Here a reply comes in only
 * far enough to clear a light grey line that runs down from its comment's
 * avatar and branches off to each reply (and to a "Vis svar" button) — the
 * line, not the indent, says what it answers. A reply's avatar is smaller
 * (REPLY_AVATAR, CommentRow) for the same reason.
 *
 * The thread is flat rows (visibility.ts), so each row draws its own piece:
 * the comment from under its avatar to its bottom, a reply its branch and,
 * when the thread goes on below it, the trunk past it. `bridge` is the space
 * the list puts between two rows, which a piece reaches up across.
 */

/** Where the line runs: down the middle of a top-level comment's 32pt avatar. */
const LINE_X = 15;
const LINE_W = 2;
/** How far a reply sits in — just clear of the line. */
export const REPLY_INDENT = 24;
export const REPLY_AVATAR = 24;
const COMMENT_AVATAR = 32;
/**
 * More room above a reply than the list's own gap (Thea, 2026-11-24): the
 * comment's time, Reagér and Svar sat as close to the reply under them as to
 * their own bubble, and read as the reply's.
 */
export const REPLY_SPACE = 8;

export type ThreadLine = "none" | "parent" | "branch" | "last";

const inThread = (r: ThreadRow<unknown> | undefined) => !!r && (r.kind === "gap" ? r.level === "reply" : r.reply);

/** Row `i`'s piece of the line: a comment with replies under it, a reply with more below it, the last one, or none. */
export function threadLine(rows: readonly ThreadRow<unknown>[], i: number): ThreadLine {
  const below = inThread(rows[i + 1]);
  if (!inThread(rows[i])) return below ? "parent" : "none";
  return below ? "branch" : "last";
}

/**
 * A row of the thread with its piece of the line; a reply (and a reply's gap
 * button) indented. `at` is how far down the row its branch meets it: the
 * middle of a reply's avatar, or of the button.
 */
export function Threaded({ line, bridge, at = REPLY_AVATAR / 2, t, children }: { line: ThreadLine; bridge: number; at?: number; t: Theme; children: ReactNode }) {
  if (line === "none") return children;
  const color = t.border;
  return (
    <View style={line !== "parent" && { paddingLeft: REPLY_INDENT, paddingTop: REPLY_SPACE }}>
      {line === "parent" && <View pointerEvents="none" style={[styles.trunk, { top: COMMENT_AVATAR + 4, bottom: 0, backgroundColor: color }]} />}
      {/* Separate pieces that never overlap: the colour is translucent, and a
          crossing would show as a darker spot. */}
      {line === "branch" && (
        <>
          <View pointerEvents="none" style={[styles.trunk, { top: -bridge, bottom: 0, backgroundColor: color }]} />
          <View pointerEvents="none" style={[styles.tick, { top: REPLY_SPACE + at - LINE_W / 2, backgroundColor: color }]} />
        </>
      )}
      {line === "last" && <View pointerEvents="none" style={[styles.elbow, { top: -bridge, height: bridge + REPLY_SPACE + at + LINE_W / 2, borderColor: color }]} />}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  trunk: { position: "absolute", left: LINE_X, width: LINE_W },
  tick: { position: "absolute", left: LINE_X + LINE_W, width: REPLY_INDENT - LINE_X - LINE_W, height: LINE_W },
  elbow: { position: "absolute", left: LINE_X, width: REPLY_INDENT - LINE_X, borderLeftWidth: LINE_W, borderBottomWidth: LINE_W, borderBottomLeftRadius: 8 },
});

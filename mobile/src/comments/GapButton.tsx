import { useEffect, useRef } from "react";
import { Pressable, StyleSheet } from "react-native";

import { revealBatch } from "../../../next-app/lib/commentVisibility";
import type { Theme } from "../ui/theme";
import { useT } from "../i18n";
import m from "../i18n/messages/post";
import { CHROME_SCALE } from "../post/Media";
import { Text } from "../ui/Text";
import type { GapRow } from "./visibility";
import { Ionicons } from "../ui/icons";

/**
 * "⊕ N kommentarer" / "+ Vis svar (N)" — the web's CommentGapButton. A tap
 * reveals the next 3 from each visible edge (`revealBatch`) and asks for the
 * whole thread. While the gap holds fewer rows than its number — a card's
 * preview carries only some — the tap waits for the thread, so what it reveals
 * is the next 3 in the thread's order, not rows from far apart. While the count
 * is unknown the button holds its place, invisible. A reply-level button is
 * indented by its row (ThreadLine.tsx), as a reply is.
 */
export function GapButton({ row, t, onReveal, earlier = false }: { row: GapRow; t: Theme; onReveal: (ids: number[]) => void; /** The fold above a feed card's new comments (OSO-1411). */ earlier?: boolean }) {
  const tm = useT(m);
  const complete = row.count === null || row.gap.hiddenIds.length >= row.count;
  const waiting = useRef(false);
  useEffect(() => {
    if (!waiting.current || row.gap.hiddenIds.length === 0 || !complete) return;
    waiting.current = false;
    onReveal(revealBatch(row.gap));
  }, [row.gap, onReveal, complete]);

  const pending = row.count === null;
  const n = row.count ?? 0;
  const comment = row.level === "comment";
  return (
    <Pressable
      onPress={() => {
        const batch = complete ? revealBatch(row.gap) : [];
        if (batch.length === 0) waiting.current = true;
        onReveal(batch);
      }}
      disabled={pending}
      hitSlop={6}
      style={[styles.button, pending && { opacity: 0 }]}
      accessibilityRole="button"
      accessibilityElementsHidden={pending}
      importantForAccessibility={pending ? "no-hide-descendants" : "auto"}
    >
      <Ionicons name={comment ? "add-circle-outline" : "add"} size={comment ? 18 : 14} color={t.primary} />
      <Text style={[comment ? styles.comment : styles.reply, { color: t.primary }]} maxFontSizeMultiplier={CHROME_SCALE}>
        {!comment ? tm.gapReplies(n) : earlier ? tm.gapEarlier(n) : tm.gapComments(n)}
      </Text>
    </Pressable>
  );
}

/** Where a reply-level button's thread line meets it: the middle of its row. */
export const GAP_MIDDLE = 16;

const styles = StyleSheet.create({
  button: { flexDirection: "row", alignItems: "center", gap: 5, alignSelf: "flex-start", minHeight: 32 },
  comment: { fontSize: 13, fontWeight: "600" },
  reply: { fontSize: 12, fontWeight: "700" },
});

import { createContext, useRef, type ReactNode } from "react";
import { StyleSheet, View } from "react-native";

/**
 * The tab KeptPages is showing. A tab row on a kept page follows it (TabRow
 * `followsPages`): a context reaches the rows on the hidden pages too, which
 * are otherwise left alone, so every row's line slides at once and the page
 * that comes into sight has its line on its way.
 */
export const KeptActive = createContext<string | null>(null);

/**
 * Whether the page around it is the one in sight. A tab row on a hidden page
 * snaps where it belongs and keeps quiet: only the row in sight may say where
 * the row is scrolled (TabRow `memory`), or a hidden one, sliding from its own
 * old place, made the row coming into sight start from the wrong place and
 * slide past every tab between a second time (measured 2026-10-07).
 */
export const KeptShown = createContext<boolean | null>(null);

/**
 * PAGES BEHIND A TAB ROW, KEPT ONCE VISITED: the shown one on top; the others
 * laid out behind it, unseen, untouchable and silent to a screen reader. A
 * switch back to a visited tab shows a page that is already drawn instead of
 * building it again under the reader's eyes (Thea, 2026-10-07: "tabbing still
 * flickers") — the group's tabs, a group's administration, Indstillinger.
 *
 * A page out of sight is FROZEN: a switch does not draw it again (only its tab
 * row follows, through KeptActive), so a switch costs the page coming into
 * sight, not every page ever opened (Thea: "still lagging on tab changes").
 * What a hidden page does itself — its data arriving — still shows.
 */
export function KeptPages<K extends string>({ active, visited, render }: { active: K; visited: Iterable<K>; render: (key: K) => ReactNode }) {
  return (
    <KeptActive.Provider value={active}>
      <View style={styles.root}>
        {[...visited].map((key) => {
          const shown = key === active;
          return (
            <View
              key={key}
              pointerEvents={shown ? "auto" : "none"}
              accessibilityElementsHidden={!shown}
              importantForAccessibility={shown ? "auto" : "no-hide-descendants"}
              style={[StyleSheet.absoluteFill, shown ? styles.shown : styles.hidden]}
            >
              <KeptShown.Provider value={shown}>
                <Frozen shown={shown}>{shown ? render(key) : null}</Frozen>
              </KeptShown.Provider>
            </View>
          );
        })}
      </View>
    </KeptActive.Provider>
  );
}

/** The page as last drawn while it was shown: the same element, so React passes over it. */
function Frozen({ shown, children }: { shown: boolean; children: ReactNode }) {
  const last = useRef<ReactNode>(null);
  if (shown) last.current = children;
  return last.current;
}

/** The tabs visited so far, `active` included: kept for the screen's life. */
export function visit<K>(visited: Set<K>, active: K): Set<K> {
  visited.add(active);
  return visited;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  shown: { opacity: 1, zIndex: 1 },
  hidden: { opacity: 0, zIndex: 0 },
});

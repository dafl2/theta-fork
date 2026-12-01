import type { ReactNode, Ref } from "react";
import { Platform, Pressable, StyleSheet, View, useWindowDimensions } from "react-native";

import { useTheme } from "./theme";
import { Ionicons } from "./icons";
import { SYSTEM_BAR_GLASS, systemBarPull } from "./layout";
import { useContentWidth } from "../shell/sides";

/**
 * The room a header button keeps around its 24px glyph (a 36px button). A
 * header that ends in one pulls it out by this much, so the glyph's edge
 * lands on the content's edge — where the feed's search and bulb stand.
 */
export const GLYPH_INSET = 6;

/**
 * How far below the phone's clock a top bar's buttons have their middle: the
 * system bar's own (56 tall on Android, 44 on iOS, 64 in a browser), so a tab's
 * own header and a pushed page's bar put them at one height.
 */
export const BAR_MID = Platform.select({ ios: 22, android: 28, default: 32 });

/**
 * A pushed page's top-bar button, pulled out of the system bar's own margin to
 * BAR_BUTTON_EDGE (Thea, 2026-10-27): `HeaderEnd` for `headerRight`,
 * `HeaderStart` for a `headerLeft` that is not the "‹" (a ✕). Where
 * iOS 26 draws the buttons in glass, it is left where the system puts it.
 */
function HeaderEdge({ side, children }: { side: "start" | "end"; children: ReactNode }) {
  const pull = useBarPull();
  if (SYSTEM_BAR_GLASS) return <>{children}</>;
  return <View style={side === "end" ? { marginRight: -pull } : { marginLeft: -pull }}>{children}</View>;
}

/**
 * How far a top bar's button is pulled out of the bar's own margin. Not
 * sideways: there Android clips the bar's button slot at its edge, and the
 * pulled ✕ and ‹ lost the ends of their strokes (Thea, 2026-11-26).
 */
export function useBarPull(): number {
  const width = useContentWidth();
  // The window's own shape: in a drawer or a Modal the content is the whole width sideways too.
  const { width: whole, height } = useWindowDimensions();
  return whole > height ? 0 : systemBarPull(width);
}
export const HeaderEnd = ({ children }: { children: ReactNode }) => <HeaderEdge side="end">{children}</HeaderEdge>;
export const HeaderStart = ({ children }: { children: ReactNode }) => <HeaderEdge side="start">{children}</HeaderEdge>;

/**
 * An icon button at a top bar's end: its glyph at the box's right edge, so the
 * box need not be pulled out past the bar's slot — centred in iOS 26's glass
 * circle.
 */
export const HEADER_END_ICON = {
  minWidth: 36,
  minHeight: 36,
  alignItems: SYSTEM_BAR_GLASS ? "center" : "flex-end",
  justifyContent: "center",
} as const;

/** A drawing's room left of its stroke, pulled out of sight — not under glass, which centres it. */
export function pullBearing(px: number) {
  return SYSTEM_BAR_GLASS ? undefined : { marginLeft: -px };
}

/** A tab root's header buttons, top right: discover (the compass), then + (create). */
export function HeaderButtons({ children }: { children: ReactNode }) {
  return <View style={styles.row}>{children}</View>;
}

export function HeaderIconButton({ icon, label, onPress, size = 25, children }: { icon?: keyof typeof Ionicons.glyphMap; label: string; onPress: () => void; size?: number; children?: ReactNode }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} hitSlop={8} accessibilityRole="button" accessibilityLabel={label} style={styles.button}>
      {children ?? (icon && <Ionicons name={icon} size={size} color={t.primary} />)}
    </Pressable>
  );
}

/** A round header button's size: the feed's order, search and bulb. */
export const ROUND_BUTTON = 36;

/**
 * A ROUND HEADER BUTTON, the feed's top row's (order, search, Giv feedback):
 * a purple glyph in a 36pt circle, t.surface2 behind it while pressed. `ref`
 * for a menu opened from it (SortButton).
 */
export function HeaderRoundButton({ label, hint, onPress, ref, children }: { label: string; hint?: string; onPress: () => void; ref?: Ref<View>; children: ReactNode }) {
  const t = useTheme();
  return (
    <Pressable
      ref={ref}
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityHint={hint}
      hitSlop={8}
      style={({ pressed }) => [styles.round, pressed && { backgroundColor: t.surface2 }]}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  round: { width: ROUND_BUTTON, height: ROUND_BUTTON, borderRadius: ROUND_BUTTON / 2, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 4 },
  button: { minWidth: 36, minHeight: 36, alignItems: "center", justifyContent: "center" },
});

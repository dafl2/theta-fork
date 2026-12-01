import { useEffect, useState } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";
import Animated, { Easing, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";

import { CARD_INSET } from "./layout";
import { Text } from "./Text";
import { useTheme } from "./theme";

/**
 * ONE LIST, A FEW WAYS TO SEE IT — the web's Segmented (components/ui/Segmented.tsx):
 * Kommende / Tidligere, Aktive / Største / Nyeste, Deltagere / Interesserede.
 * One grey track; the chosen option is lifted out of it — white (a step
 * lighter in dark mode) and bold — and the chip SLIDES to the option you
 * choose. As wide as its words unless `fill`, when the options share the row.
 * `accessibilityLabel` names the switch for a screen reader (the web's `label`),
 * needed where two of them stand on one screen (Begivenheder: Alle / Mine).
 */
export function Segmented<K extends string>({
  options,
  value,
  onChange,
  fill = false,
  style,
  accessibilityLabel,
}: {
  options: { key: K; label: string }[];
  value: K;
  onChange: (k: K) => void;
  fill?: boolean;
  style?: StyleProp<ViewStyle>;
  accessibilityLabel?: string;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const [layouts, setLayouts] = useState<Partial<Record<K, { x: number; width: number }>>>({});
  const x = useSharedValue(0);
  const w = useSharedValue(0);
  const at = layouts[value];
  // THE SLIDING CHIP ONLY ONCE IT HAS ITS PLACE: until then the chosen option
  // carries the chip's colour itself. Swapping on `at` alone left one frame
  // with the chip at width 0 — no highlight — before the effect placed it: a
  // switch drawn for the first time (Udforsk grupper's Kort view) blinked
  // (Thea, 2026-10-27).
  const [placed, setPlaced] = useState(false);
  useEffect(() => {
    if (!at) return;
    const smooth = placed && !reduced;
    x.value = smooth ? withTiming(at.x, SLIDE) : at.x;
    w.value = smooth ? withTiming(at.width, SLIDE) : at.width;
    if (!placed) setPlaced(true);
  }, [at?.x, at?.width, reduced]); // eslint-disable-line react-hooks/exhaustive-deps
  const chip = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }], width: w.value }));
  return (
    <View style={[styles.segmented, fill ? styles.segmentedFill : styles.segmentedInline, { backgroundColor: t.segTrack }, style]} accessibilityRole="tablist" accessibilityLabel={accessibilityLabel}>
      {placed && <Animated.View pointerEvents="none" style={[styles.chip, { backgroundColor: t.segChip }, chip]} />}
      {options.map((o) => {
        const on = o.key === value;
        return (
          <Pressable
            key={o.key}
            onPress={() => onChange(o.key)}
            onLayout={(e) => {
              const { x: lx, width } = e.nativeEvent.layout;
              setLayouts((prev) => (prev[o.key]?.x === lx && prev[o.key]?.width === width ? prev : { ...prev, [o.key]: { x: lx, width } }));
            }}
            accessibilityRole="tab"
            accessibilityState={{ selected: on }}
            style={[styles.segment, fill && styles.segmentFill, !placed && on && { backgroundColor: t.segChip }]}
          >
            {/* The bold word holds the room, so the words do not move when the choice does. */}
            <View>
              <Text maxFontSizeMultiplier={2} style={[styles.segLabel, { fontWeight: "600", opacity: 0 }]} accessibilityElementsHidden importantForAccessibility="no">
                {o.label}
              </Text>
              <Text maxFontSizeMultiplier={2} style={[styles.segLabel, styles.segShown, { color: on ? t.text : t.muted, fontWeight: on ? "600" : "500" }]}>
                {o.label}
              </Text>
            </View>
          </Pressable>
        );
      })}
    </View>
  );
}

const SLIDE = { duration: 250, easing: Easing.out(Easing.cubic) };

const styles = StyleSheet.create({
  segmented: { flexDirection: "row", gap: 2, marginHorizontal: CARD_INSET, marginVertical: 8, padding: 3, borderRadius: 10 },
  segmentedInline: { alignSelf: "flex-start" },
  segmentedFill: { alignSelf: "stretch" },
  segment: { minHeight: 30, paddingHorizontal: 14, alignItems: "center", justifyContent: "center", borderRadius: 8 },
  // Sharing the row: each an equal part, with only a little room round its
  // words, so five (Afventer … Alle) fit a phone's width as on the web.
  segmentFill: { flex: 1, paddingHorizontal: 4 },
  chip: { position: "absolute", left: 0, top: 3, bottom: 3, borderRadius: 8 },
  segLabel: { fontSize: 13 },
  segShown: { position: "absolute", left: 0, right: 0, textAlign: "center" },
});

import type { ReactNode } from "react";
import { ActivityIndicator, Pressable, StyleSheet, View, type ViewStyle } from "react-native";

import { Text } from "./Text";

/** What stands in for a missing cover (events, profiles, sub-groups): Violet Light, the web's `bg-violet-400`.
 *  Solid — Theta has no brand gradients (the indigo→pink one read as Meta's). */
export const BRAND_COVER = "#a783ff";

/** Deep Violet, the web's `bg-violet-600`: white on it is 5.9:1. */
const BUTTON_FILL = "#6e31ff";

/** The web's primary call to action (login's "Log ind"): white on Deep Violet, rounded-xl.
 *  Pressed darkens it rather than fading it, which would pale it under the white text. */
export function GradientButton({
  label,
  onPress,
  disabled,
  busy,
  style,
  icon,
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  busy?: boolean;
  style?: ViewStyle;
  icon?: ReactNode;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled || busy}
      accessibilityRole="button"
      accessibilityState={{ disabled: !!disabled, busy: !!busy }}
      style={[styles.wrap, { opacity: disabled ? 0.5 : 1 }, style]}
    >
      {({ pressed }) => (
        <View style={[styles.fill, { backgroundColor: BUTTON_FILL }]}>
          {pressed && <View pointerEvents="none" style={styles.pressed} />}
          {busy ? <ActivityIndicator color="#fff" /> : icon}
          <Text style={styles.label}>{label}</Text>
        </View>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrap: { borderRadius: 12, overflow: "hidden" },
  fill: { height: 46, flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 8 },
  label: { color: "#fff", fontSize: 15, fontWeight: "500" },
  pressed: { position: "absolute", top: 0, right: 0, bottom: 0, left: 0, backgroundColor: "rgba(0,0,0,0.1)" },
});

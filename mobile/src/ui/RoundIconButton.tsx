import { Pressable, StyleSheet } from "react-native";

import { Ionicons } from "./icons";
import { useTheme } from "./theme";

/**
 * A ROUND PICTURE BUTTON on the muted fill, 44pt — the finger's whole size:
 * the head of a login card (‹, ×; Figma "Theta — Opslagskort"). Its name is its
 * accessible name. A small square one with an edge is IconButton.
 */
export function RoundIconButton({ icon, label, onPress }: { icon: "chevron-back" | "close"; label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} style={({ pressed }) => [styles.round, { backgroundColor: t.surface, opacity: pressed ? 0.7 : 1 }]}>
      <Ionicons name={icon} size={icon === "close" ? 20 : 24} color={t.text} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  round: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
});

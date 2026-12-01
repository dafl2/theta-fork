import { StyleSheet, View } from "react-native";

import { Ionicons } from "./icons";
import { Text } from "./Text";
import { useTheme, type Theme } from "./theme";

export type ChipTone = "plain" | "primary" | "warn" | "green" | "danger";

const COLORS: Record<ChipTone, (t: Theme) => [bg: string, fg: string]> = {
  plain: (t) => [t.surface, t.muted],
  primary: (t) => [t.primaryMuted, t.primary],
  warn: (t) => [t.warnBg, t.warn],
  green: (t) => [t.greenBg, t.green],
  danger: (t) => [t.surface, t.danger],
};

/**
 * A small rounded label: a role, a status, "AI", "Skjult", an affiliation. The
 * web's Badge (components/ui/Badge.tsx). One shape for every label in the app;
 * the tone carries what it says.
 */
export function Chip({ label, tone = "plain", icon }: { label: string; tone?: ChipTone; icon?: keyof typeof Ionicons.glyphMap }) {
  const [bg, fg] = COLORS[tone](useTheme());
  return (
    <View style={[styles.chip, { backgroundColor: bg }]}>
      {icon && <Ionicons name={icon} size={10} color={fg} />}
      <Text numberOfLines={2} maxFontSizeMultiplier={2} style={{ color: fg, fontSize: 12, fontWeight: "500" }}>
        {label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  chip: { flexDirection: "row", alignItems: "center", gap: 3, paddingHorizontal: 8, paddingVertical: 2, borderRadius: 10, alignSelf: "flex-start", maxWidth: 200 },
});

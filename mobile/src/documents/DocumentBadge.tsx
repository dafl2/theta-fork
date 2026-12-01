import { StyleSheet, useColorScheme, View } from "react-native";

import { Text } from "../ui/Text";
import { useT } from "../i18n";
import m from "../i18n/messages/documents";

/** The web's EXTENSION_ICONS (components/DocumentBadge.tsx): one colour per kind of file, on every surface. */
const COLORS: Record<string, [light: string, dark: string, fg: string, fgDark: string]> = {
  pdf: ["#fee2e2", "rgba(127,29,29,0.3)", "#b91c1c", "#f87171"],
  doc: ["#dbeafe", "rgba(30,58,138,0.3)", "#1d4ed8", "#60a5fa"],
  docx: ["#dbeafe", "rgba(30,58,138,0.3)", "#1d4ed8", "#60a5fa"],
  odt: ["#dbeafe", "rgba(30,58,138,0.3)", "#1d4ed8", "#60a5fa"],
  ods: ["#dcfce7", "rgba(20,83,45,0.3)", "#15803d", "#4ade80"],
  odp: ["#ffedd5", "rgba(124,45,18,0.3)", "#c2410c", "#fb923c"],
};
const OTHER: [string, string, string, string] = ["#f3f4f6", "#1f2937", "#4b5563", "#9ca3af"];

/** The coloured file-type square a document is drawn with. */
export function ExtensionBadge({ extension, size = 40 }: { extension: string | null; size?: number }) {
  const dark = useColorScheme() === "dark";
  const t = useT(m);
  const [bg, bgDark, fg, fgDark] = COLORS[(extension ?? "").toLowerCase()] ?? OTHER;
  return (
    <View style={[styles.badge, { width: size, height: size, backgroundColor: dark ? bgDark : bg }]} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      <Text maxFontSizeMultiplier={1} style={{ color: dark ? fgDark : fg, fontSize: size > 48 ? 14 : 11, fontWeight: "700" }}>
        {(extension || t.fileFallback).toUpperCase()}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  badge: { borderRadius: 8, alignItems: "center", justifyContent: "center" },
});

import { StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { useTheme } from "./theme";
import { Button } from "./Button";
import { Ionicons } from "./icons";
import { Text } from "./Text";

/**
 * A page or list with nothing to show: an icon, a heading, the web's second
 * line when there is one, and a way forward ("Prøv igen") when there is one —
 * an empty list, a page that failed, a page not kept offline (OfflineState).
 * `heading`: the page's title, for heading navigation, when nothing else names it.
 */
export function Empty({
  icon,
  title,
  text,
  action,
  heading,
  style,
}: {
  icon?: keyof typeof Ionicons.glyphMap;
  title: string;
  text?: string;
  action?: { label: string; onPress: () => void; busy?: boolean };
  heading?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const t = useTheme();
  return (
    // One element for VoiceOver — but not over a button, which would be lost in it.
    // A heading stays apart from its hint, for heading navigation.
    <View style={[styles.empty, style]} accessible={!action && !heading}>
      {icon && <Ionicons name={icon} size={40} color={t.subtle} />}
      <Text accessibilityRole={action || heading ? "header" : undefined} style={[styles.title, { color: t.text }]}>
        {title}
      </Text>
      {text ? <Text style={[styles.text, { color: t.muted }]}>{text}</Text> : null}
      {action && (
        <Button label={action.label} onPress={action.onPress} busy={action.busy} style={styles.button} />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { alignItems: "center", gap: 6, paddingVertical: 40, paddingHorizontal: 24 },
  title: { fontSize: 16, fontWeight: "600", textAlign: "center" },
  text: { fontSize: 14, fontWeight: "400", textAlign: "center" },
  button: { marginTop: 8 },
});

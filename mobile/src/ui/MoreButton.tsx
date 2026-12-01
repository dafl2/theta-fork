import { Pressable, StyleSheet, type Insets, type StyleProp, type ViewStyle } from "react-native";

import { Ionicons } from "./icons";
import { useTheme } from "./theme";

/**
 * THE ⋮ (OSO-1339, WCAG 2.5.1): one tap opens what a hold or a swipe offers —
 * on a comment, a message, a list row. The app's one "more" button, vertical
 * dots as the web's, in one size and colour; each place gives it the room it
 * has (`style`) and a name that says whose actions they are.
 */
export function MoreButton({
  label,
  onPress,
  onPressIn,
  style,
  hitSlop,
}: {
  label: string;
  onPress: () => void;
  onPressIn?: () => void;
  style?: StyleProp<ViewStyle>;
  /** A small box's target, out to the room around it. */
  hitSlop?: Insets;
}) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} onPressIn={onPressIn} hitSlop={hitSlop} style={[styles.button, style]} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name="ellipsis-vertical" size={18} color={t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { alignItems: "center", justifyContent: "center" },
});

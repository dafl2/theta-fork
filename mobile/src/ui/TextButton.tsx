import { Pressable, StyleSheet, type Insets, type StyleProp, type TextStyle, type ViewStyle } from "react-native";

import { Text } from "./Text";
import { useTheme } from "./theme";

/**
 * A BUTTON THAT IS ONLY WORDS, in the link colour: "Jeg har glemt min
 * adgangskode", "Send igen". 14pt semibold, as a small Button's words, unless
 * `textStyle` says otherwise; `hitSlop` makes it as big as a finger where it
 * is drawn smaller. `role` "link" when it opens a page rather than acts.
 */
export function TextButton({
  label,
  onPress,
  disabled = false,
  hitSlop,
  style,
  textStyle,
  role = "button",
}: {
  label: string;
  onPress: () => void;
  disabled?: boolean;
  hitSlop?: number | Insets;
  style?: StyleProp<ViewStyle>;
  textStyle?: StyleProp<TextStyle>;
  role?: "button" | "link";
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole={role}
      accessibilityState={{ disabled }}
      hitSlop={hitSlop}
      style={({ pressed }) => [styles.button, style, { opacity: disabled ? 0.5 : pressed ? 0.6 : 1 }]}
    >
      <Text style={[styles.label, { color: t.link }, textStyle]}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { justifyContent: "center" },
  label: { fontSize: 14, fontWeight: "600" },
});

import { forwardRef } from "react";
import { StyleSheet, type StyleProp, type TextInputProps, type ViewStyle } from "react-native";

import { TextInput } from "./Text";
import { useTheme, type Theme } from "./theme";

/**
 * A FORM'S TEXT BOX — the web's components/ui/Input.tsx and Textarea.tsx: a
 * white box (gray-800 in dark) with the field's grey edge, radius 12 as a
 * card's. `multiline` makes it a textarea, three lines tall to start.
 * `invalid` draws the edge red. A field drawn inside a list row is
 * FieldRow (List.tsx); a search is SearchField.
 */
export const TextField = forwardRef<TextInput, TextInputProps & { invalid?: boolean }>(function TextField({ invalid, multiline, style, ...props }, ref) {
  const t = useTheme();
  return (
    <TextInput
      ref={ref}
      multiline={multiline}
      {...props}
      style={[fieldStyle(t, invalid), styles.text, multiline && styles.multiline, { color: t.text }, style]}
    />
  );
});

/** The box alone, for something that opens a picker but should look like a field. */
export function fieldStyle(t: Theme, invalid = false): StyleProp<ViewStyle> {
  return [styles.field, { backgroundColor: t.field, borderColor: invalid ? t.danger : t.fieldBorder }];
}

const styles = StyleSheet.create({
  field: { minHeight: 44, borderWidth: 1, borderRadius: 12, paddingHorizontal: 12, paddingVertical: 10 },
  text: { fontSize: 16 },
  multiline: { minHeight: 80, paddingTop: 10, textAlignVertical: "top" },
});

import { Pressable, StyleSheet } from "react-native";

import { useConfirm } from "./confirm";
import { Ionicons } from "./icons";
import { useTheme } from "./theme";

/**
 * A ROW'S ACTION IN ONE TAP (OSO-1339, WCAG 2.5.1): what a swipe reveals —
 * Slet, Send igen — as a 44 pt icon button at the row's end, so a hand that
 * cannot swipe reaches it too. The swipe stays. A SIBLING of the row's own
 * press, never inside it: a press in a press is none for a screen reader.
 * `ask`: the caller's own question, where its action has none of its own —
 * a tap is easier to make by mistake than a swipe and a press on what it
 * revealed. The caller words it (Fjern is not Slet), and leaves it out where
 * the action already asks or is meant not to.
 */
export function RowAction({ icon, label, onPress, ask }: { icon: "trash-outline" | "refresh-outline"; label: string; onPress: () => void; ask?: { title: string; action: string } }) {
  const t = useTheme();
  const { confirm } = useConfirm();
  const press = () => (ask === undefined ? onPress() : confirm(ask.title, "", ask.action, onPress));
  return (
    <Pressable onPress={press} style={styles.button} accessibilityRole="button" accessibilityLabel={label}>
      <Ionicons name={icon} size={20} color={icon === "trash-outline" ? t.danger : t.muted} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
});

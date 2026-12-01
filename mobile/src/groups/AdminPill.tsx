import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { pendingTotal } from "../admin/logic";
import type { Theme } from "../ui/theme";
import { useT } from "../i18n";
import m from "../i18n/messages/groups";
import { Text } from "../ui/Text";
import type { Group } from "./api";
import { Ionicons } from "../ui/icons";

/**
 * "ADMIN" ON A GROUP YOU MODERATE (OSO-970) — the web side menu's way into a
 * group's admin pages (`AdminButton`, next-app/components/SideMenu.tsx), with
 * what is waiting in its corner and in its name. In Mine grupper's rows, and
 * as "Admin ›" right of the name in the group card (`arrow`).
 *
 * BESIDE THE ROW, NOT INSIDE IT: VoiceOver reads a pressable as one element
 * with everything in it, so a pill inside the row could not be reached on its
 * own. Outlined, as the web's, so it reads as a button of its own on a row
 * that is one too; it fills while pressed. Its reach (`hitSlop`) is the
 * row's height and its own right edge, never back over the row beside it.
 */
export function AdminPill({ t, group, onPress, arrow, style }: { t: Theme; group: Group; onPress: () => void; arrow?: boolean; style?: StyleProp<ViewStyle> }) {
  const tm = useT(m);
  const waiting = pendingTotal(group);
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="link"
      accessibilityLabel={waiting > 0 ? tm.manageGroupWaiting(group.name, waiting) : tm.manageGroup(group.name)}
      hitSlop={{ top: 9, bottom: 9, left: 0, right: 12 }}
      style={({ pressed }) => [styles.pill, arrow && styles.withArrow, { borderColor: pressed ? t.text : t.subtle }, pressed && { backgroundColor: t.text }, style]}
    >
      {({ pressed }) => (
        <>
          <Text maxFontSizeMultiplier={2} style={[styles.text, { color: pressed ? t.card : t.text }]}>
            {tm.admin}
          </Text>
          {arrow && <Ionicons name="chevron-forward" size={12} color={pressed ? t.card : t.text} />}
          {waiting > 0 && (
            <View style={[styles.badge, { backgroundColor: t.primary, borderColor: t.card }]}>
              <Text maxFontSizeMultiplier={2} style={[styles.badgeText, { color: t.primaryText }]}>
                {waiting > 99 ? "99+" : waiting}
              </Text>
            </View>
          )}
        </>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  pill: { minHeight: 26, paddingHorizontal: 10, paddingVertical: 2, borderRadius: 999, borderWidth: 1, justifyContent: "center" },
  withArrow: { flexDirection: "row", alignItems: "center", gap: 2, paddingRight: 7 },
  text: { fontSize: 12, fontWeight: "600" },
  badge: { position: "absolute", top: -9, right: -9, minWidth: 20, minHeight: 20, paddingHorizontal: 5, borderRadius: 999, borderWidth: 2, alignItems: "center", justifyContent: "center" },
  badgeText: { fontSize: 11, fontWeight: "700" },
});

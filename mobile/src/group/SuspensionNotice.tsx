import { StyleSheet, View } from "react-native";
import { formatShortDateTime, THETA_TIME_ZONE } from "../../../next-app/lib/dates";
import m from "../../../next-app/lib/i18n/messages/suspension";
import { useTheme } from "../ui/theme";
import { useLocale, useT } from "../i18n";
import { CARD_INSET } from "../ui/layout";
import { Text } from "../ui/Text";
import type { Group } from "../post/types";

/**
 * The web's `SuspensionBanner` (OSO-1105), in its words: under the group card
 * on every tab, and in place of the comment box on a post. The moderator's
 * reason is not here — it is in the notification.
 */
export function SuspensionNotice({ group, inset = true }: { group: Group | undefined; inset?: boolean }) {
  const t = useTheme();
  const tm = useT(m);
  const locale = useLocale();
  const until = group?.viewerMembership?.suspendedUntil;
  if (!until) return null;
  return (
    <View
      accessible
      style={[
        styles.notice,
        inset && { marginHorizontal: CARD_INSET },
        { backgroundColor: t.warnBg, borderColor: t.warnBorder },
      ]}
    >
      <Text style={[styles.title, { color: t.warn }]}>
        {tm.suspendedUntil(formatShortDateTime(until, locale, THETA_TIME_ZONE))}
      </Text>
      <Text style={[styles.body, { color: t.text }]}>{tm.canStillRead}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  notice: { marginTop: 8, padding: 12, borderRadius: 12, borderWidth: StyleSheet.hairlineWidth, gap: 2 },
  title: { fontSize: 14, fontWeight: "600", lineHeight: 20 },
  body: { fontSize: 13, fontWeight: "400", lineHeight: 18 },
});

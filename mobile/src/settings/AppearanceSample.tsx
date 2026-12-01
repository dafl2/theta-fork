import { StyleSheet, View } from "react-native";

import { useTheme } from "../ui/theme";
import { useT } from "../i18n";
import m from "../i18n/messages/settings";
import post from "../i18n/messages/post";
import { BODY_LINE, BODY_SIZE } from "../post/blocks";
import { BarButton } from "../post/PostCard";
import { CommentIcon, ShareIcon, SmilePlusIcon } from "../ui/icons";
import { Text } from "../ui/Text";

/**
 * UDSEENDE'S SAMPLE (OSO-1243/1244/1245), the web's AppearanceSample
 * (next-app/components/AppearanceSample.tsx): a small made-up post — a name,
 * a time, a few lines with one link — in the post's type and the theme's
 * tokens, so a change of size, weight, contrast or language shows here at
 * once; under it the card's own Reagér · Kommenter · Del, in the app's words
 * for the chosen language (OSO-1339). Not a
 * `PostCard`: there is no post behind it. A picture of the settings above,
 * so a screen reader skips it; its link goes nowhere.
 */
export function AppearanceSample() {
  const t = useTheme();
  const tm = useT(m);
  const tp = useT(post);
  return (
    <View style={styles.sample} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <View style={styles.byline}>
        <View style={[styles.face, { backgroundColor: t.primaryMuted }]}>
          <Text style={[styles.initials, { color: t.primary }]}>KH</Text>
        </View>
        <View>
          <Text style={[styles.name, { color: t.text }]}>{tm.sampleName}</Text>
          <Text style={[styles.time, { color: t.muted }]}>{tm.sampleTime}</Text>
        </View>
      </View>
      <Text style={[styles.body, { color: t.text }]}>
        {tm.sampleText}{" "}
        <Text style={{ color: t.primary, textDecorationLine: "underline" }}>{tm.sampleLink}</Text>
      </Text>
      <View style={[styles.bar, { borderTopColor: t.border }]}>
        <BarButton t={t} active={false} icon={<SmilePlusIcon color={t.muted} />} label={tp.react} />
        <BarButton t={t} active={false} icon={<CommentIcon color={t.muted} />} label={tp.comment} />
        <BarButton t={t} active={false} icon={<ShareIcon color={t.muted} />} label={tp.share} />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  sample: { padding: 16, gap: 10 },
  byline: { flexDirection: "row", alignItems: "center", gap: 10 },
  face: { width: 36, height: 36, borderRadius: 18, alignItems: "center", justifyContent: "center" },
  initials: { fontSize: 13, fontWeight: "600" },
  name: { fontSize: 15, fontWeight: "500" },
  time: { fontSize: 13 },
  body: { fontSize: BODY_SIZE, lineHeight: BODY_LINE },
  // The card's bar (PostCard `bar`), its three side by side; a large text size wraps them.
  bar: { flexDirection: "row", flexWrap: "wrap", justifyContent: "space-around", columnGap: 16, borderTopWidth: StyleSheet.hairlineWidth },
});

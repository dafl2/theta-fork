import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { Theme } from "../ui/theme";
import { BlockBody, type BodyLinks } from "../post/blocks";
import { Ionicons } from "../ui/icons";
import { Text } from "../ui/Text";
import type { EventDoc } from "./api";

/**
 * AN EVENT'S FAQ (OSO-1227), as the web draws it (next-app/components/EventFaq.tsx):
 * each question a button that folds its answer out under it, the answer
 * rendered from `answerBlocks` like the description. A folded answer is not
 * rendered, so a screen reader does not walk into it.
 */
export function EventFaq({ faq, t, links }: { faq: EventDoc["faq"]; t: Theme; links: BodyLinks }) {
  return (
    <View>
      {faq.map((item, i) => (
        <FaqItem key={`${i}:${item.question}`} item={item} first={i === 0} t={t} links={links} />
      ))}
    </View>
  );
}

function FaqItem({ item, first, t, links }: { item: EventDoc["faq"][number]; first: boolean; t: Theme; links: BodyLinks }) {
  const [open, setOpen] = useState(false);
  return (
    <View style={!first && { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: t.cardBorder }}>
      <Pressable
        onPress={() => setOpen((o) => !o)}
        accessibilityRole="button"
        accessibilityState={{ expanded: open }}
        style={styles.question}
      >
        <Text style={{ color: t.text, fontSize: 15, fontWeight: "600", flex: 1 }}>{item.question}</Text>
        <Ionicons name={open ? "chevron-up" : "chevron-down"} size={18} color={t.muted} />
      </Pressable>
      {open && (
        <View style={styles.answer}>
          <BlockBody blocks={item.answerBlocks} fallback={item.answer} t={t} selectable links={links} />
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  question: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 48 },
  answer: { paddingBottom: 12 },
});

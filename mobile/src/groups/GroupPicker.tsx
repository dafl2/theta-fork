import { useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";

import type { Group } from "@theta/api-client";
import { memberCountLabel } from "../../../next-app/lib/counts";
import m from "../../../next-app/lib/i18n/messages/cGroupPicker";
import { useLocale, useT } from "../i18n";
import { Ionicons } from "../ui/icons";
import { FieldRow, Section, ValueRow } from "../ui/List";
import { Text } from "../ui/Text";
import { useTheme } from "../ui/theme";
import { GroupTile } from "./GroupTile";

/** What the picker needs of a group: one of `useMyGroups`, or an event's group summary. */
export type PickerGroup = Pick<Group, "id" | "name"> & Partial<Pick<Group, "memberCount" | "coverSquareUrl2x" | "coverImageUrl">>;

/**
 * CHOOSE GROUPS FROM A LIST (OSO-1494), the web's GroupPicker
 * (next-app/components/GroupPicker.tsx) as a settings card: the chosen ones as
 * chips with a ✕, a search field, and the groups still to pick under it,
 * narrowed by what is typed. A tap on a row picks it.
 *
 * `value` is ids; an id with no group in `options` or `named` keeps no chip
 * but stays in `value`: a change never drops what the caller could not name.
 */
export function GroupPicker({
  title,
  footer,
  label,
  options,
  value,
  onChange,
  named = [],
  fixed,
}: {
  title?: string;
  footer?: string;
  /** The search field's name and placeholder. */
  label: string;
  /** The groups that can be picked. */
  options: PickerGroup[];
  value: Group["id"][];
  onChange: (ids: Group["id"][]) => void;
  /** Groups that may be chosen but are not `options` (an event's groups the reader cannot pick), for their chips. */
  named?: PickerGroup[];
  /** A chosen group the reader may not remove: its chip has no ✕. */
  fixed?: (id: Group["id"]) => boolean;
}) {
  const t = useTheme();
  const tm = useT(m);
  const locale = useLocale();
  const [query, setQuery] = useState("");
  const term = query.trim().toLocaleLowerCase(locale);
  const shown = options.filter((g) => !value.includes(g.id) && g.name.toLocaleLowerCase(locale).includes(term));
  const chips = value.flatMap((id) => {
    const g = options.find((o) => o.id === id) ?? named.find((o) => o.id === id);
    return g ? [g] : [];
  });

  return (
    <Section title={title} footer={footer}>
      {chips.length > 0 && (
        <View style={styles.chips}>
          {chips.map((g) => (
            <View key={g.id} style={[styles.chip, { backgroundColor: t.primaryMuted }]}>
              <GroupTile id={g.id} name={g.name} cover={g.coverSquareUrl2x ?? g.coverImageUrl} size={24} />
              <Text numberOfLines={1} style={[styles.chipText, { color: t.text }]}>
                {g.name}
              </Text>
              {fixed?.(g.id) ? (
                <View style={styles.chipEnd} />
              ) : (
                <Pressable
                  onPress={() => onChange(value.filter((v) => v !== g.id))}
                  accessibilityRole="button"
                  accessibilityLabel={tm.remove(g.name)}
                  // 28 to see, 44 to tap.
                  hitSlop={8}
                  style={({ pressed }) => [styles.remove, pressed && { opacity: 0.5 }]}
                >
                  <Ionicons name="close" size={16} color={t.muted} />
                </Pressable>
              )}
            </View>
          ))}
        </View>
      )}
      {options.length > 0 && (
        <FieldRow label={label} labelHidden value={query} onChangeText={setQuery} placeholder={label} autoCorrect={false} autoCapitalize="none" returnKeyType="search" />
      )}
      {shown.map((g) => {
        const count = g.memberCount !== undefined ? memberCountLabel(g.memberCount, locale) : undefined;
        return (
          <Pressable
            key={g.id}
            onPress={() => {
              onChange([...value, g.id]);
              setQuery("");
            }}
            accessibilityRole="button"
            accessibilityLabel={[g.name, count].filter(Boolean).join(", ")}
            style={({ pressed }) => [styles.row, pressed && { backgroundColor: t.surface2 }]}
          >
            <GroupTile id={g.id} name={g.name} cover={g.coverSquareUrl2x ?? g.coverImageUrl} size={32} />
            <View style={{ flex: 1 }}>
              <Text numberOfLines={1} style={{ color: t.text, fontSize: 16 }}>
                {g.name}
              </Text>
              {count ? <Text style={{ color: t.muted, fontSize: 13 }}>{count}</Text> : null}
            </View>
            <Ionicons name="add-circle-outline" size={22} color={t.primary} />
          </Pressable>
        );
      })}
      {term !== "" && shown.length === 0 && <ValueRow label={tm.noneFound} />}
    </Section>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, paddingHorizontal: 12, paddingVertical: 10 },
  chip: { flexDirection: "row", alignItems: "center", gap: 6, maxWidth: "100%", minHeight: 32, borderRadius: 16, paddingLeft: 4 },
  chipText: { flexShrink: 1, fontSize: 15 },
  chipEnd: { width: 8 },
  remove: { width: 28, height: 28, alignItems: "center", justifyContent: "center" },
  row: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 52, paddingHorizontal: 16, paddingVertical: 6 },
});

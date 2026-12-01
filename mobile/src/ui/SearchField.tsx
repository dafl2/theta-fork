import { useRef, useState } from "react";
import { Pressable, StyleSheet, View, type StyleProp, type ViewStyle } from "react-native";

import { useT } from "../i18n";
import common from "../i18n/messages/common";
import { Ionicons, SearchIcon } from "./icons";
import { CARD_INSET } from "./layout";
import { TextInput } from "./Text";
import { useTheme } from "./theme";

/**
 * THE SEARCH FIELD — every one in the app (Beskeder, Mine grupper, a group's
 * lists, the emoji picker) is this one, drawn as iOS's own search bar (the
 * main search's, Niels 2026-10-20): a round-ended bar, and a round ✕ beside
 * it while you search that empties it and puts the keyboard away. Its words
 * are centred in it (Android's text field pads the text off-centre unless
 * told not to). Where iOS has the header's own search bar, that is used instead.
 *
 * ITS OWN TEXT (OSO-1621): in a drawer (the emoji picker) the caller's `value`
 * comes one render late, as `Sheet` hands its rows over from an effect. In
 * between, react-native's TextInput saw its new native text against the old
 * `value` and wrote the old one back, so each letter flickered and the caret
 * jumped back and forth. The field's text now changes with the keystroke; a
 * `value` the caller changes itself (emptied on close) still wins.
 */
export function SearchField({ value, onChangeText, placeholder, label, style, autoFocus, onSubmitEditing, maxLength }: { value: string; onChangeText: (v: string) => void; placeholder: string; label?: string; style?: StyleProp<ViewStyle>; autoFocus?: boolean; onSubmitEditing?: () => void; maxLength?: number }) {
  const t = useTheme();
  const tc = useT(common);
  const input = useRef<TextInput>(null);
  const [text, setText] = useState(value);
  const [given, setGiven] = useState(value);
  if (value !== given) {
    setGiven(value);
    setText(value);
  }
  const change = (v: string) => {
    setText(v);
    onChangeText(v);
  };
  const bar = { backgroundColor: t.field, borderColor: t.fieldBorder };
  return (
    <View style={[styles.searchRow, style]}>
      <View style={[styles.search, bar]}>
        <SearchIcon size={20} color={t.text} />
        <TextInput
          ref={input}
          value={text}
          onChangeText={change}
          placeholder={placeholder}
          accessibilityLabel={label ?? placeholder.replace(/[.…]+$/, "")}
          autoCorrect={false}
          returnKeyType="search"
          autoFocus={autoFocus}
          onSubmitEditing={onSubmitEditing}
          maxLength={maxLength}
          style={[styles.searchInput, { color: t.text }]}
        />
      </View>
      {/* While a search is typed in, after the keyboard has gone too. The only clear button: iOS's own in the field would be a second. */}
      {text !== "" && (
        <Pressable
          onPress={() => {
            change("");
            input.current?.blur();
          }}
          accessibilityRole="button"
          accessibilityLabel={tc.clearSearch}
          style={({ pressed }) => [styles.searchCancel, bar, pressed && { opacity: 0.6 }]}
        >
          <Ionicons name="close" size={24} color={t.text} />
        </Pressable>
      )}
    </View>
  );
}

/** The search bar's height, iOS's. */
const SEARCH_H = 44;

const styles = StyleSheet.create({
  searchRow: { flexDirection: "row", alignItems: "center", gap: 10, marginHorizontal: CARD_INSET, marginTop: 8, marginBottom: 4 },
  // The bar and its ✕ as iOS's: round-ended, with the field's edge (ui/theme.ts).
  search: { flex: 1, flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, height: SEARCH_H, borderRadius: SEARCH_H / 2, borderWidth: StyleSheet.hairlineWidth },
  searchCancel: { width: SEARCH_H, height: SEARCH_H, borderRadius: SEARCH_H / 2, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  searchInput: { flex: 1, height: SEARCH_H, fontSize: 17, fontWeight: "400", paddingVertical: 0, textAlignVertical: "center", includeFontPadding: false },
});

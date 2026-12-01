import { StyleSheet, View } from "react-native";

import { MoreButton } from "./MoreButton";

/** The room a row keeps for its ⋮ (`RowMenu`), on every row, with or without one. */
export const ROW_MENU_ROOM = 44;

/**
 * A ROW'S ⋮ (OSO-1339, WCAG 2.5.1): one tap opens what its swipes and its
 * long-press offer. Laid over the row's right end, beside its press, not in
 * it; the row keeps `ROW_MENU_ROOM` free there.
 */
export function RowMenu({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <View style={styles.slot} pointerEvents="box-none">
      <MoreButton label={label} onPress={onPress} style={styles.menu} />
    </View>
  );
}

const styles = StyleSheet.create({
  slot: { position: "absolute", right: 0, top: 0, bottom: 0, width: ROW_MENU_ROOM, justifyContent: "center" },
  menu: { width: ROW_MENU_ROOM, minHeight: 44, flex: 1 },
});

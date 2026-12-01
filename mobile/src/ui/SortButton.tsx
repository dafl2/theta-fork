import { useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { HeaderRoundButton, ROUND_BUTTON } from "./HeaderButtons";
import { ContextMenu, measureTarget, type ContextTarget } from "./ContextMenu";
import { SortIcon } from "./icons";
import { useTheme } from "./theme";

/**
 * HOW A LIST IS ORDERED, as on the web's phone (next-app SortMenu): the ⇅
 * alone in a boxed button, its name saying the order, and a menu with a ✓ on
 * the current one. One button for every list with an order: Udforsk grupper,
 * a group's posts and the feed.
 *
 * `look`: `box` (Udforsk grupper); `plain`, the glyph alone in grey, no box
 * (a group's posts, as on the web's phone); `header`, in a page's top row
 * with the look of the buttons beside it — the feed's search and bulb:
 * HeaderRoundButton.
 */
export function SortButton<T extends string>({
  sort,
  options,
  onChange,
  label,
  name,
  look = "box",
}: {
  sort: T;
  options: readonly T[];
  onChange: (sort: T) => void;
  /** An order's name: "Mest aktive". */
  label: (sort: T) => string;
  /** The button's name, given the current order's: "Sortér opslag: Populært". */
  name: (current: string) => string;
  look?: "box" | "plain" | "header";
}) {
  const t = useTheme();
  const button = useRef<View>(null);
  const [menu, setMenu] = useState<ContextTarget | null>(null);
  const open = () => measureTarget(button.current, (target) => setMenu({ ...target, from: "button" }), look === "box" ? styles.button.borderRadius : ROUND_BUTTON / 2);
  return (
    <>
      {look === "header" ? (
        <HeaderRoundButton ref={button} onPress={open} label={name(label(sort))}>
          <SortIcon size={24} color={t.primary} />
        </HeaderRoundButton>
      ) : (
        <Pressable
          ref={button}
          onPress={open}
          accessibilityRole="button"
          accessibilityLabel={name(label(sort))}
          hitSlop={8}
          style={({ pressed }) => (look === "plain" ? styles.plain : [styles.button, { borderColor: t.cardBorder, backgroundColor: pressed ? t.surface : t.card }])}
        >
          <SortIcon size={18} color={look === "plain" ? t.muted : t.text} />
        </Pressable>
      )}
      <ContextMenu
        target={menu}
        actions={options.map((k) => ({ key: k, label: label(k), icon: k === sort ? "checkmark" : undefined }))}
        onAction={(k) => {
          setMenu(null);
          if (k !== sort) onChange(k as T);
        }}
        onClose={() => setMenu(null)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  button: { width: 36, height: 36, borderRadius: 10, borderWidth: StyleSheet.hairlineWidth, alignItems: "center", justifyContent: "center" },
  plain: { width: 36, height: 36, alignItems: "center", justifyContent: "center" },
});

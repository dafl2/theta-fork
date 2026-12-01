import { useEffect, useMemo, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, useWindowDimensions, View } from "react-native";
import { useKeyboardState } from "react-native-keyboard-controller";
import type { SharedValue } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import type { BubbleRect } from "./MessageBubble";
import { myReactions, type ClusterPos } from "./format";
import { MessageMenuIos } from "./MessageMenuIos";
import { QUICK_REACTIONS, type Theme } from "../ui/theme";
import type { Message } from "./types";
import { placeBar, ReactionBar, type BarFrame } from "../post/Reactions";
import { useFloating } from "../ui/Floating";
import { Ionicons } from "../ui/icons";
import { Text } from "../ui/Text";

export type MenuAction = { key: string; label: string; icon: keyof typeof Ionicons.glyphMap; destructive?: boolean; onPress: () => void };

export type MessageMenuProps = {
  /** `pos`: the bubble's corners, for iOS's lifted copy. `noBar`: the ⋮'s, the actions alone (its Reagér brings the bar). */
  target: { message: Message; rect: BubbleRect; pos: ClusterPos; noBar?: boolean } | null;
  t: Theme;
  actions: MenuAction[];
  /** The face a held finger is on (MessageBubble's hold), lifted. */
  hover: number | null;
  /** Where the bar is, once placed: written here, read by the hold. */
  frame: SharedValue<BarFrame | null>;
  /** A face of QUICK_REACTIONS, or its length for "+". */
  onPick: (i: number) => void;
  onClose: (fromThing: boolean) => void;
};

const OPTIONS = QUICK_REACTIONS.map((emoji) => ({ emoji, url: null }));
const CELLS = OPTIONS.length + 1;
/** The least room between the bar and the actions row. */
const ROW_GAP = 12;

/** iOS has Signal's menu (OSO-1434); Android and the web preview Messenger's. */
export const MessageMenu = Platform.OS === "ios" ? MessageMenuIos : MessageMenuRow;

/**
 * A HELD MESSAGE, as in Messenger (OSO-1180): the reaction bar rises from the
 * bubble to just above it, and the actions sit in a row at the bottom of the
 * screen — over the composer, or on the keyboard if it is up: it stays up.
 * Nothing else moves or dims, and a touch anywhere else closes it
 * (`ui/Floating`).
 */
function MessageMenuRow({ target, t, actions, hover, frame, onPick, onClose }: MessageMenuProps) {
  const insets = useSafeAreaInsets();
  const { width: screenW } = useWindowDimensions();
  const keyboard = useKeyboardState((s) => (s.isVisible ? s.height : 0));
  // The taps reach today's handlers from a node drawn only when what it shows changes.
  const latest = useRef({ actions, onPick });
  latest.current = { actions, onPick };
  // What the row shows: a new label (another language) or icon draws it again.
  const actionsShown = actions.map((a) => `${a.key}|${a.label}|${a.icon}|${a.destructive ? 1 : 0}`).join(",");
  // Where the actions row's top really is (window coordinates, as the
  // bubble's rect): the bar keeps clear of it however tall its labels wrap
  // and wherever the keyboard put it. The bar waits for it.
  const row = useRef<View>(null);
  const [rowTop, setRowTop] = useState<number | null>(null);
  useEffect(() => {
    if (!target) setRowTop(null);
  }, [target]);
  // Over the header if the message is up there; never on the actions row.
  const at = useMemo(
    () => (target && !target.noBar && rowTop !== null ? placeBar(target.rect, CELLS, target.message.isMine ? "end" : "start", screenW, { top: insets.top + 4, bottom: rowTop - ROW_GAP }) : null),
    [target, rowTop, screenW, insets.top],
  );
  useEffect(() => {
    frame.value = at ? { ...at, cells: CELLS } : null;
  }, [at, frame]);
  const node = useMemo(() => {
    if (!target) return null;
    const { message } = target;
    const act = (key: string) => latest.current.actions.find((a) => a.key === key)?.onPress();
    return (
      <>
        {/* Keyed by the message: another one's bar rises anew. */}
        {at && (
          <View key={message.id} style={[styles.place, at]}>
            <ReactionBar
              rise
              focus
              hover={hover}
              options={OPTIONS}
              selected={myReactions(message)}
              onPress={(i) => latest.current.onPick(i)}
            />
          </View>
        )}
        <View ref={row} onLayout={() => row.current?.measureInWindow((_x, y) => setRowTop(y))} style={[styles.actions, { bottom: keyboard, paddingBottom: (keyboard ? 0 : insets.bottom) + 6, backgroundColor: t.menu, borderTopColor: t.border }]}>
          {actions.map((a) => (
            <Pressable key={a.key} onPress={() => act(a.key)} accessibilityRole="menuitem" style={({ pressed }) => [styles.action, pressed && { backgroundColor: t.surface }]}>
              <Ionicons name={a.icon} size={22} color={a.destructive ? t.danger : t.text} />
              {/* A long label (Greenlandic, large text) wraps rather than being cut. */}
              <Text style={[styles.label, { color: a.destructive ? t.danger : t.text }]}>{a.label}</Text>
            </Pressable>
          ))}
        </View>
      </>
    );
  }, [target, at, hover, keyboard, insets.bottom, actionsShown, t]); // eslint-disable-line react-hooks/exhaustive-deps
  useFloating(node, onClose);
  return null;
}

const styles = StyleSheet.create({
  place: { position: "absolute" },
  actions: { position: "absolute", left: 0, right: 0, flexDirection: "row", paddingTop: 6, borderTopWidth: StyleSheet.hairlineWidth },
  action: { flex: 1, alignItems: "center", gap: 4, paddingVertical: 8, borderRadius: 12 },
  label: { fontSize: 13, textAlign: "center", paddingHorizontal: 2 },
});

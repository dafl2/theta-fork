import { BlurView } from "expo-blur";
import { useEffect, useMemo, useRef, useState } from "react";
import { Pressable, StyleSheet, useColorScheme, useWindowDimensions, View } from "react-native";
import Animated, { Easing, useAnimatedProps, useAnimatedStyle, useReducedMotion, useSharedValue, withSpring, withTiming } from "react-native-reanimated";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { myReactions } from "./format";
import { BubbleBody } from "./MessageBubble";
import type { MessageMenuProps } from "./MessageMenu";
import { QUICK_REACTIONS } from "../ui/theme";
import { placeBar, REACTION_BAR_H, ReactionBar } from "../post/Reactions";
import { useFloating } from "../ui/Floating";
import { Ionicons } from "../ui/icons";
import { Text } from "../ui/Text";

/**
 * The blur comes in by its strength, not by its parent's opacity: iOS draws a
 * blur under a see-through parent wrongly, and it flickered on opening.
 */
const AnimatedBlur = Animated.createAnimatedComponent(BlurView);
const BLUR = 40;

const OPTIONS = QUICK_REACTIONS.map((emoji) => ({ emoji, url: null }));
const CELLS = OPTIONS.length + 1;
const ROW_H = 50;
/** The list's padding, top and bottom together. */
const LIST_PAD = 12;
const GAP = 10;
const EDGE = 8;
/** The real bubble shrinks to this while held (MessageBubble): the copy starts there. */
const HELD = 0.96;
/** And grows to this, a little over its own size. */
const LIFT = 1.03;

/**
 * A HELD MESSAGE ON iOS, as in Signal (OSO-1434): the screen blurs, the bubble
 * lifts where it was, the reaction bar sits above it and the actions below in
 * one rounded list, icons first. Android keeps Messenger's row (MessageMenu).
 *
 * Over the app (`ui/Floating`), not in a Modal: the finger that held the
 * message is still down and can slide onto a face. The keyboard is put away
 * before it opens (MessageBubble): near the bottom the list needs that room.
 * When the bubble is near an edge, bubble, bar and list shift together.
 *
 * A tap on the blur closes it; the keyboard stays down (OSO-1604). A screen reader
 * closes it with Floating's own Luk; the blur is hidden from it.
 */
export function MessageMenuIos({ target, t, actions, hover, frame, onPick, onClose }: MessageMenuProps) {
  const insets = useSafeAreaInsets();
  const { height: screenH, width: screenW } = useWindowDimensions();
  const scheme = useColorScheme();
  const reduced = useReducedMotion();
  const fade = useSharedValue(0);
  const lift = useSharedValue(0);
  const shift = useSharedValue(0);
  // The taps reach today's handlers from a node drawn only when what it shows changes.
  const latest = useRef({ actions, onPick, onClose });
  latest.current = { actions, onPick, onClose };
  const actionsShown = actions.map((a) => `${a.key}|${a.label}|${a.icon}|${a.destructive ? 1 : 0}`).join(",");

  // Measured once laid out: a label can wrap (Greenlandic, large text).
  const [listH, setListH] = useState<number | null>(null);
  useEffect(() => {
    if (!target) setListH(null);
  }, [target]);
  const rect = target?.rect;
  const h = listH ?? actions.length * ROW_H + LIST_PAD;
  const minY = insets.top + EDGE;
  const maxY = screenH - insets.bottom - EDGE;
  // The lifted copy's edges, grown around its centre.
  const grow = rect ? (rect.height * (LIFT - 1)) / 2 : 0;
  const y0 = rect ? rect.y - grow : 0;
  const y1 = rect ? rect.y + rect.height + grow : 0;
  // From the ⋮ there is no bar until its Reagér: no room is kept for it, and
  // the offset is worked out again (and the shift follows) when it comes.
  const noBar = !!target?.noBar;
  let offset = 0;
  if (rect) {
    const top = noBar ? y0 : y0 - REACTION_BAR_H - GAP;
    const bottom = y1 + GAP + h;
    if (top < minY) offset = minY - top;
    else if (bottom > maxY) offset = maxY - bottom;
    // Taller than the room: the bar stays on screen, the bubble runs under the list.
    if (top + offset < minY) offset = minY - top;
  }
  // Where they are before the shift, which moves all three (`shift`, worked out above).
  // The copy's width, grown around its centre too: the bar and list line up with its edges.
  const mine = !!target?.message.isMine;
  const wide = rect ? { ...rect, x: rect.x - (rect.width * (LIFT - 1)) / 2, width: rect.width * LIFT } : null;
  const bar = wide ? { left: placeBar(wide, CELLS, mine ? "end" : "start", screenW, { top: -Infinity, bottom: Infinity }).left, top: y0 - REACTION_BAR_H - GAP } : null;
  // Under the bubble, but never off the bottom (a tall bubble).
  const listTop = rect ? Math.min(y1 + GAP, maxY - h - offset) : 0;
  const barTop = bar ? bar.top + offset : null;
  const listW = Math.min(290, screenW - 24);
  const listLeft = wide ? (mine ? Math.max(12, wide.x + wide.width - listW) : Math.min(wide.x, screenW - listW - 12)) : 0;

  // Where a held finger finds the faces: the bar's place once shifted.
  const barLeft = bar?.left ?? null;
  useEffect(() => {
    frame.value = !noBar && barLeft !== null && barTop !== null ? { left: barLeft, top: barTop, cells: CELLS } : null;
  }, [noBar, barLeft, barTop, frame]);

  useEffect(() => {
    if (!target) {
      // Back to nothing on closing, so the next one's first frame is not the
      // last one's end (a blur that showed, went and faded in).
      fade.value = 0;
      lift.value = 0;
      shift.value = 0;
      return;
    }
    fade.value = withTiming(1, { duration: reduced ? 0 : 160 });
    lift.value = withTiming(1, { duration: reduced ? 0 : 220, easing: Easing.out(Easing.cubic) });
  }, [target, reduced, fade, lift, shift]);
  // Apart from the fade, so a measured list that moves the offset does not replay it.
  useEffect(() => {
    // Critically damped: it arrives and settles, it does not wobble.
    if (target) shift.value = reduced ? offset : withSpring(offset, { damping: 30, stiffness: 320, overshootClamping: true });
  }, [target, offset, reduced, shift]);

  const blur = useAnimatedProps(() => ({ intensity: fade.value * BLUR }));
  const dim = useAnimatedStyle(() => ({ opacity: fade.value }));
  // From the held size to a little over its own: the copy takes over from the bubble without a jump.
  const bubble = useAnimatedStyle(() => ({ transform: [{ translateY: shift.value }, { scale: HELD + lift.value * (LIFT - HELD) }] }));
  const chrome = useAnimatedStyle(() => ({ opacity: lift.value, transform: [{ translateY: shift.value }, { scale: 0.9 + lift.value * 0.1 }] }));

  const node = useMemo(() => {
    if (!target || !rect || !bar) return null;
    const { message } = target;
    const act = (key: string) => latest.current.actions.find((a) => a.key === key)?.onPress();
    return (
      <>
        <AnimatedBlur intensity={0} animatedProps={blur} tint={scheme === "dark" ? "dark" : "light"} style={StyleSheet.absoluteFill} />
        <Animated.View style={[StyleSheet.absoluteFill, styles.dim, dim]}>
          <Pressable style={StyleSheet.absoluteFill} onPress={() => latest.current.onClose(true)} accessible={false} importantForAccessibility="no" accessibilityElementsHidden />
        </Animated.View>

        {/* +1: a measured width rounds down, and a bubble one pixel narrower rewraps its text. */}
        <Animated.View style={[styles.lifted, { top: rect.y, left: rect.x, width: rect.width + 1 }, bubble]} pointerEvents="none">
          <BubbleBody message={message} pos={target.pos} t={t} />
        </Animated.View>

        {/* Keyed by the message: another one's bar comes in anew. Not from the ⋮ until its Reagér. */}
        {!target.noBar && (
          <Animated.View key={message.id} style={[styles.place, bar, chrome]}>
            <ReactionBar
              focus
              hover={hover}
              options={OPTIONS}
              selected={myReactions(message)}
              onPress={(i) => latest.current.onPick(i)}
            />
          </Animated.View>
        )}

        <Animated.View
          onLayout={(e) => setListH(e.nativeEvent.layout.height)}
          style={[styles.list, { top: listTop, left: listLeft, width: listW, backgroundColor: t.menu }, chrome]}
        >
          {actions.map((a) => (
            <Pressable key={a.key} onPress={() => act(a.key)} accessibilityRole="menuitem" style={({ pressed }) => [styles.action, pressed && { backgroundColor: t.surface }]}>
              <Ionicons name={a.icon} size={22} color={a.destructive ? t.danger : t.text} />
              {/* A long label (Greenlandic, large text) wraps rather than being cut. */}
              <Text style={[styles.label, { color: a.destructive ? t.danger : t.text }]}>{a.label}</Text>
            </Pressable>
          ))}
        </Animated.View>
      </>
    );
  }, [target, barLeft, listTop, listLeft, listW, hover, actionsShown, t, scheme]); // eslint-disable-line react-hooks/exhaustive-deps
  useFloating(node, onClose);
  return null;
}

const shadow = { shadowColor: "#000", shadowOpacity: 0.18, shadowRadius: 24, shadowOffset: { width: 0, height: 8 } };

const styles = StyleSheet.create({
  dim: { backgroundColor: "rgba(0,0,0,0.08)" },
  lifted: { position: "absolute" },
  place: { position: "absolute" },
  list: { position: "absolute", borderRadius: 22, paddingVertical: 6, ...shadow },
  action: { minHeight: ROW_H, flexDirection: "row", alignItems: "center", gap: 14, paddingHorizontal: 18, paddingVertical: 8 },
  label: { fontSize: 17, flexShrink: 1 },
});

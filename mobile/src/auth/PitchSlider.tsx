import { useEffect, useRef, useState } from "react";
import { AccessibilityInfo, StyleSheet, View, type NativeScrollEvent, type NativeSyntheticEvent } from "react-native";
import Animated, { Easing, useAnimatedScrollHandler, useAnimatedStyle, useSharedValue, type SharedValue } from "react-native-reanimated";
import Svg, { Path } from "react-native-svg";

import { useT } from "../i18n";
import m from "../i18n/messages/auth";
import { FeedbackIcon, GroupsIcon } from "../ui/icons";
import { Text } from "../ui/Text";
import { useTheme } from "../ui/theme";

/**
 * THE FRONT DOOR'S SLIDER (Figma "Theta — Opslagskort", Slider 177:5906):
 * the web's three pitch points, one at a time — who owns Theta, what you can
 * do on it, that it is still being built — each with its icon over its text.
 *
 * It moves on by itself every 8 seconds, and a swipe moves it too (the timer
 * starts again from the swipe). After the last it goes on to the first, still
 * leftwards: a copy of the first stands after the last, and the strip jumps
 * back to the real one unseen.
 *
 * THE DOTS STAY WHERE THEY ARE; only their widths change — the current one
 * long (20), the others round (6), eased in and out. They follow the strip's
 * position, not the settled index, so they change WITH a swipe as with the
 * timer's move. The row's width never changes, so nothing beside it moves.
 *
 * Reduce motion and a running screen reader: it does not move by itself
 * (WCAG 2.2.2); a screen reader moves it as an adjustable ("1 af 3").
 */

const INTERVAL_MS = 8000;
const DOT = 6;
const DOT_LONG = 20;

/**
 * The two line icons' stroke on screen (Thea, 2026-11-28): Feather's font drew
 * the group at 3.7, the bulb was 1.5. At the same width the group, spread over
 * the whole square, looked the lighter of the two, so it draws a little wider.
 */
const PITCH_STROKE = 2.5;
const PITCH_STROKE_GROUPS = 2.8;

/**
 * `bleed`: the side padding of what holds it. The strip reaches out over it to
 * the screen's edges, so a point moving in or out is cut by the screen, not
 * by the padding; each point keeps the padding inside it, so at rest the text
 * sits where it did. `maxWidth` is the text's, not the strip's.
 */
export function PitchSlider({ bleed = 0, maxWidth = 444 }: { bleed?: number; maxWidth?: number }) {
  const t = useTheme();
  const tr = useT(m);
  const points = [
    { icon: <HandshakeIcon size={44} color={t.text} stroke={PITCH_STROKE} />, text: tr.pitchOwned },
    { icon: <GroupsIcon size={44} color={t.text} stroke={PITCH_STROKE_GROUPS} />, text: tr.pitchFeatures },
    { icon: <FeedbackIcon size={44} color={t.text} stroke={PITCH_STROKE} />, text: tr.pitchFeedback },
  ];
  const count = points.length;
  const [width, setWidth] = useState(0);
  const [index, setIndex] = useState(0);
  const strip = useRef<Animated.ScrollView>(null);
  // Where the strip is, in points: what the dots follow.
  const x = useSharedValue(0);
  const onScroll = useAnimatedScrollHandler((e) => {
    x.value = e.contentOffset.x;
  });
  const [still, setStill] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);

  // Reduce motion or a screen reader: it stays where the person puts it.
  useEffect(() => {
    let gone = false;
    const check = async () => {
      const [reduce, reader] = await Promise.all([
        AccessibilityInfo.isReduceMotionEnabled().catch(() => false),
        AccessibilityInfo.isScreenReaderEnabled().catch(() => false),
      ]);
      if (!gone) setStill(reduce || reader);
    };
    void check();
    const a = AccessibilityInfo.addEventListener("reduceMotionChanged", check);
    const b = AccessibilityInfo.addEventListener("screenReaderChanged", check);
    return () => {
      gone = true;
      a.remove();
      b.remove();
    };
  }, []);

  const goTo = (next: number, animated = true) => {
    if (!width) return;
    // `count` is the copy of the first after the last.
    strip.current?.scrollTo({ x: next * width, animated });
    setIndex(next % count);
  };

  // The 8 seconds, again from the start after every move (a swipe included).
  useEffect(() => {
    clearTimeout(timer.current);
    if (still || !width) return;
    timer.current = setTimeout(() => goTo(index + 1), INTERVAL_MS);
    return () => clearTimeout(timer.current);
    // `goTo` reads `width`, which is a dependency already.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, still, width]);

  const settled = (e: NativeSyntheticEvent<NativeScrollEvent>) => {
    if (!width) return;
    const at = Math.round(e.nativeEvent.contentOffset.x / width);
    // On the copy of the first: back to the real one, unseen.
    if (at >= count) {
      strip.current?.scrollTo({ x: 0, animated: false });
      setIndex(0);
    } else {
      setIndex(at);
    }
  };

  return (
    <View
      style={[styles.slider, { marginHorizontal: -bleed }]}
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={points[index].text}
      accessibilityValue={{ text: tr.pitchPoint(index + 1, count) }}
      accessibilityActions={[{ name: "increment" }, { name: "decrement" }]}
      onAccessibilityAction={(e) => {
        if (e.nativeEvent.actionName === "increment") goTo((index + 1) % count);
        if (e.nativeEvent.actionName === "decrement") goTo((index + count - 1) % count);
      }}
    >
      <Animated.ScrollView
        ref={strip}
        horizontal
        onScroll={onScroll}
        scrollEventThrottle={16}
        pagingEnabled
        showsHorizontalScrollIndicator={false}
        onMomentumScrollEnd={settled}
        // The copy of the first, after the last (see above).
        contentContainerStyle={{ width: width * (count + 1) }}
        importantForAccessibility="no-hide-descendants"
      >
        {[...points, points[0]].map((p, i) => (
          <View key={i} style={[styles.page, { width, paddingHorizontal: bleed }]}>
            <View style={[styles.point, { maxWidth }]}>
              {p.icon}
              <Text style={[styles.text, { color: t.text }]}>{p.text}</Text>
            </View>
          </View>
        ))}
      </Animated.ScrollView>
      <View style={styles.dots} importantForAccessibility="no-hide-descendants">
        {points.map((_, i) => (
          <Dot key={i} at={i} count={count} x={x} width={width} color={t.muted} />
        ))}
      </View>
    </View>
  );
}

/**
 * One dot: long while the strip is on its point, round a whole page away, and
 * eased in and out between. The first's copy after the last counts as the first.
 */
function Dot({ at, count, x, width, color }: { at: number; count: number; x: SharedValue<number>; width: number; color: string }) {
  const style = useAnimatedStyle(() => {
    const ease = Easing.inOut(Easing.ease);
    const page = width ? x.value / width : 0;
    let away = Math.abs(page - at);
    if (at === 0) away = Math.min(away, Math.abs(page - count));
    const near = ease(Math.max(0, 1 - away));
    return { width: DOT + (DOT_LONG - DOT) * near };
  });
  return <Animated.View style={[styles.dot, { backgroundColor: color }, style]} />;
}

/**
 * A handshake as a line icon — the web's HANDSHAKE_GLYPH in
 * next-app/app/login/Pitch.tsx, kept identical.
 */
const HANDSHAKE_PATHS = [
  "M11 17l2 2a1 1 0 1 0 3-3",
  "m14 14 2.5 2.5a1 1 0 1 0 3-3l-3.88-3.88a3 3 0 0 0-4.24 0l-.88.88a1 1 0 1 1-3-3l2.81-2.81a5.79 5.79 0 0 1 7.06-.87l.47.28a2 2 0 0 0 1.42.25L21 4",
  "m21 3 1 11h-2",
  "M3 3 2 14l6.5 6.5a1 1 0 1 0 3-3",
  "M3 4h8",
];

export function HandshakeIcon({ size, color, stroke }: { size: number; color: string; stroke: number }) {
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke={color} strokeWidth={stroke} strokeLinecap="round" strokeLinejoin="round" accessibilityElementsHidden importantForAccessibility="no">
      {HANDSHAKE_PATHS.map((d) => (
        <Path key={d} d={d} />
      ))}
    </Svg>
  );
}

const styles = StyleSheet.create({
  slider: { alignSelf: "stretch", gap: 24, paddingBottom: 24 },
  page: { alignItems: "center" },
  point: { width: "100%", alignItems: "center", gap: 24, paddingHorizontal: 4 },
  text: { fontSize: 16, lineHeight: 26, fontWeight: "400", textAlign: "center" },
  dots: { flexDirection: "row", alignSelf: "center", alignItems: "center", gap: 4 },
  dot: { height: DOT, borderRadius: DOT / 2 },
});

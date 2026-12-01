import { useEffect } from "react";
import { Pressable, StyleSheet } from "react-native";
import Animated, { useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";

import { useTheme } from "./theme";

/**
 * THE ON/OFF SWITCH — the web's (next-app/components/ui/Switch.tsx), not the
 * platform's: a 44×24 track, a 16px white knob 4px from its edge, purple when
 * on and grey when off, the knob sliding across. One look on iOS, Android and
 * the web (Thea, 2026-10-07: "all native toggles same as web").
 */
export function Switch({
  value,
  onValueChange,
  disabled = false,
  dimmed = disabled,
  accessibilityLabel,
  accessibilityHint,
}: {
  value: boolean;
  onValueChange: (next: boolean) => void;
  disabled?: boolean;
  /** Drawn faded; as `disabled` unless told otherwise (`SwitchRow`'s `locked`). */
  dimmed?: boolean;
  accessibilityLabel?: string;
  accessibilityHint?: string;
}) {
  const t = useTheme();
  const reduced = useReducedMotion();
  const x = useSharedValue(value ? ON_X : OFF_X);
  useEffect(() => {
    x.value = reduced ? (value ? ON_X : OFF_X) : withTiming(value ? ON_X : OFF_X, { duration: 150 });
  }, [value, reduced, x]);
  const knob = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  return (
    <Pressable
      onPress={() => onValueChange(!value)}
      disabled={disabled}
      hitSlop={10}
      accessibilityRole="switch"
      accessibilityState={{ checked: value, disabled }}
      accessibilityLabel={accessibilityLabel}
      accessibilityHint={accessibilityHint}
      style={[styles.track, { backgroundColor: value ? t.switchOn : t.switchOff }, dimmed && styles.disabled]}
    >
      <Animated.View style={[styles.knob, knob]} />
    </Pressable>
  );
}

/**
 * A `SwitchRow`'s switch: `locked` (set elsewhere, the phone's own setting)
 * is disabled but NOT faded; only a plain `disabled` fades. Both given as
 * booleans: an undefined `dimmed` would fall back to `disabled`, and a locked
 * switch faded after all.
 */
export function rowSwitchState(disabled: boolean | undefined, locked: boolean | undefined) {
  return { disabled: !!(disabled || locked), dimmed: !!disabled };
}

const OFF_X = 4;
const ON_X = 24;

const styles = StyleSheet.create({
  track: { width: 44, height: 24, borderRadius: 12, justifyContent: "center" },
  knob: { width: 16, height: 16, borderRadius: 8, backgroundColor: "#ffffff" },
  disabled: { opacity: 0.5 },
});

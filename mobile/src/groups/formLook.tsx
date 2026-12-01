import { useEffect, useRef, type ReactNode, type Ref } from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import Animated, { Easing, runOnJS, useAnimatedStyle, useReducedMotion, useSharedValue, withTiming } from "react-native-reanimated";

import { linkParts } from "../../../next-app/lib/linkParts";
import { useTheme } from "../ui/theme";
import { Ionicons } from "../ui/icons";
import { Text, TextInput } from "../ui/Text";

/**
 * THE CREATE PAGE AS ON THE WEB (OSO-1174): the web's create form and wizard
 * on a phone, drawn in Native — each field's name over a bordered box, the
 * choices as cards — so the two look alike (next-app/app/grupper/opret/
 * parts.tsx). Its folds open and shut as the web's do.
 */

const EASE = Easing.inOut(Easing.ease);
const FOLD_MS = 300;

/**
 * The web's Fold: content that slides open and shut, 300ms, fading as it
 * goes. Only its own height moves, so what is under it follows by itself —
 * nothing else animates, and nothing overlaps. While open and still, it takes
 * its content's height as it is (a box growing as it is typed in grows at
 * once). Its content stays mounted, as the web's; while shut it is out of
 * reach and out of the reading. At once with "reduce motion" on. `appear`:
 * shut at first, and opens once its content has a height (a row just added);
 * `onShut`: once it has folded shut (the row may go).
 *
 * The slide runs on the UI thread, so typing and re-renders never stall it.
 */
export function Fold({ open, appear = false, onShut, children }: { open: boolean; appear?: boolean; onShut?: () => void; children: ReactNode }) {
  const reduced = useReducedMotion();
  const height = useSharedValue(0);
  const p = useSharedValue(appear ? 0 : open ? 1 : 0);
  const measured = useRef(false);
  // Folding shut, with `onShut` still to come: said on unmount too (the step left mid-fold), or the row would stay.
  const shutting = useRef<(() => void) | null>(null);
  const shut = () => {
    const then = shutting.current;
    shutting.current = null;
    then?.();
  };
  const go = (to: number) => {
    shutting.current = to === 0 ? (onShut ?? null) : null;
    p.value = withTiming(to, { duration: reduced ? 0 : FOLD_MS, easing: EASE }, (done) => {
      if (done && to === 0) runOnJS(shut)();
    });
  };
  // On unmount, a moment later: the rows above have the answers as they are by then.
  useEffect(() => () => void setTimeout(shut), []);
  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    go(open ? 1 : 0);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- a turn of `open`, nothing else
  }, [open]);
  // Open and still, no limit: the content's own height holds as it changes.
  const style = useAnimatedStyle(() => ({ maxHeight: p.value >= 1 ? 100000 : height.value * p.value, opacity: p.value }));
  return (
    <Animated.View
      style={[styles.fold, style]}
      pointerEvents={open ? "auto" : "none"}
      accessibilityElementsHidden={!open}
      importantForAccessibility={open ? "auto" : "no-hide-descendants"}
    >
      {/* Its own height, whatever the fold's: what the fold opens to. */}
      <View
        onLayout={(e) => {
          height.value = e.nativeEvent.layout.height;
          if (measured.current) return;
          measured.current = true;
          if (appear && open) go(1);
        }}
      >
        {children}
      </View>
    </Animated.View>
  );
}

/** The web's Card: the form's one box. */
export function FormCard({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <View style={[styles.card, { backgroundColor: t.card, borderColor: t.cardBorder }]}>{children}</View>;
}

/** A field's name; `required` is the web's red *, `note` its quieter "valgfrit". */
export function Label({ text, required, note, heading }: { text: string; required?: boolean; note?: string; heading?: boolean }) {
  const t = useTheme();
  return (
    // `heading`: a section's name (Undergrupper, Regler), not one field's (WCAG 1.3.1).
    <Text accessibilityRole={heading ? "header" : undefined} style={[styles.label, { color: t.text }]}>
      {text}
      {required ? <Text style={{ color: t.danger }}> *</Text> : null}
      {note ? <Text style={[styles.note, { color: t.muted }]}>{`  ${note}`}</Text> : null}
    </Text>
  );
}

/** A field's "what is this for", or a section's, under its name. */
export function Help({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <Text style={[styles.help, { color: t.muted }]}>{children}</Text>;
}

/** Native rows (an arrow, ticks) in a box drawn as a TextField's (ui/TextField). */
export function RowBox({ children }: { children: ReactNode }) {
  const t = useTheme();
  return <View style={[styles.rowBox, { borderColor: t.fieldBorder, backgroundColor: t.field }]}>{children}</View>;
}

/** A radio drawn as a card (the web's choiceCard): a circle, a name and its line. */
export function ChoiceCard({ label, text, tag, icon, selected, onPress }: {
  label: string;
  text?: string;
  /** The web's badge after the name ("Forslag"). */
  tag?: string;
  /** In place of the radio: the wizard's kinds show a picture and a tick when chosen. */
  icon?: ReactNode;
  selected: boolean;
  onPress: () => void;
}) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={text ? `${label}, ${text}` : label}
      // The kinds (with a picture) have no pressed look: their colour and tick answer a tap.
      style={({ pressed }) => [
        styles.choice,
        { borderColor: selected ? t.primary : t.fieldBorder, backgroundColor: selected ? t.primaryMuted : t.field },
        pressed && !icon && { opacity: 0.7 },
      ]}
    >
      {icon ?? (
        <View style={[styles.radio, { borderColor: selected ? t.primary : t.subtle }]}>
          {selected && <View style={[styles.radioDot, { backgroundColor: t.primary }]} />}
        </View>
      )}
      <View style={{ flex: 1 }}>
        <Text style={[styles.choiceLabel, { color: t.text }]}>
          {label}
          {tag ? <Text style={[styles.tag, { color: t.primary }]}>{`  ${tag}`}</Text> : null}
        </Text>
        {text ? <Text style={[styles.help, { color: t.muted }]}>{text}</Text> : null}
      </View>
      {/* The tick's room is kept unchosen too, so a pick never rewraps the text. The circle comes with
          its colour: given its colour later, it came out square on Android. */}
      {icon ? (
        <View style={styles.tickRoom}>
          {selected && (
            <View style={[styles.chosenTick, { backgroundColor: t.primary }]}>
              <Ionicons name="checkmark" size={13} color={t.primaryText} />
            </View>
          )}
        </View>
      ) : null}
    </Pressable>
  );
}

/** A tick with its name set as the form's field names, and its line under it: Native's tick, the web's place. */
export function TickRow({ label, help, checked, onPress }: { label: string; help?: string; checked: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      accessibilityLabel={label}
      accessibilityHint={help}
      style={({ pressed }) => [styles.tick, pressed && { opacity: 0.7 }]}
    >
      <View style={{ flex: 1 }}>
        <Label text={label} />
        {help ? <Help>{help}</Help> : null}
      </View>
      <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={24} color={checked ? t.primary : t.subtle} />
    </Pressable>
  );
}

/** A tick in a RowBox, set as the form's other choices (Faner's tabs); `note`: quieter, after the name. */
export function TickLine({ label, note, checked, disabled, onPress }: { label: string; note?: string; checked: boolean; disabled?: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      disabled={disabled}
      accessibilityRole="checkbox"
      accessibilityState={{ checked, disabled }}
      accessibilityLabel={note ? `${label}, ${note}` : label}
      style={({ pressed }) => [styles.tickLine, pressed && { backgroundColor: t.surface2 }, disabled && { opacity: 0.5 }]}
    >
      <Text style={[styles.radioText, { color: t.text }]}>
        {label}
        {note ? <Text style={[styles.note, { color: t.muted }]}>{`  ${note}`}</Text> : null}
      </Text>
      <Ionicons name={checked ? "checkmark-circle" : "ellipse-outline"} size={20} color={checked ? t.primary : t.subtle} />
    </Pressable>
  );
}

/** A plain radio with its name (the web's documents choice). */
export function RadioLine({ label, selected, onPress }: { label: string; selected: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="radio"
      accessibilityState={{ checked: selected }}
      accessibilityLabel={label}
      style={({ pressed }) => [styles.radioLine, pressed && { opacity: 0.7 }]}
    >
      <View style={[styles.radio, styles.radioCentred, { borderColor: selected ? t.primary : t.subtle }]}>
        {selected && <View style={[styles.radioDot, { backgroundColor: t.primary }]} />}
      </View>
      <Text style={[styles.radioText, { color: t.text }]}>{label}</Text>
    </Pressable>
  );
}

/** "+ Tilføj …" (the web's ADD_CLASS). */
export function AddLink({ label, onPress }: { label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={8} style={({ pressed }) => [styles.add, pressed && { opacity: 0.6 }]}>
      <Text style={[styles.addText, { color: t.primary }]}>+ {label}</Text>
    </Pressable>
  );
}

/** The ✕ beside a row being written. */
export function RemoveX({ label, onPress }: { label: string; onPress: () => void }) {
  const t = useTheme();
  return (
    <Pressable onPress={onPress} accessibilityRole="button" accessibilityLabel={label} hitSlop={4} style={({ pressed }) => [styles.remove, pressed && { opacity: 0.6 }]}>
      <Ionicons name="close" size={20} color={t.muted} />
    </Pressable>
  );
}

/** The web's Notice, yellow: why Opret waits. */
export function WarnNotice({ title, text, children }: { title: string; text: string; children?: ReactNode }) {
  const t = useTheme();
  return (
    // `children` (an action) full width under the words, at the box's foot (the web's Notice).
    <View style={[styles.notice, children ? styles.noticeWithAction : null, { backgroundColor: t.warnBg, borderColor: t.warnBorder }]}>
      <View style={styles.noticeTop}>
        <Ionicons name="warning-outline" size={20} color={t.warn} />
        <View style={{ flex: 1 }}>
          <Text style={[styles.noticeTitle, { color: t.warn }]}>{title}</Text>
          <Text style={[styles.help, { color: t.text, marginTop: 2 }]}>{text}</Text>
        </View>
      </View>
      {children}
    </View>
  );
}

/** A message's text with its [bracketed] words as links (`linkParts`), each to its `onPress` in turn. */
export function LinkedText({ text, links, style }: { text: string; links: (() => void)[]; style?: object }) {
  const t = useTheme();
  return (
    <Text style={style}>
      {linkParts(text).map((part, i) =>
        part.link === null ? (
          part.text
        ) : (
          <Text
            key={i}
            accessibilityRole="link"
            onPress={links[part.link]}
            style={{ color: t.primary, textDecorationLine: "underline" }}
          >
            {part.text}
          </Text>
        ),
      )}
    </Text>
  );
}

export const formStyles = StyleSheet.create({
  /** Space between a card's fields, as the web's space-y-5. */
  stack: { gap: 20 },
  field: { gap: 4 },
});

const styles = StyleSheet.create({
  // "scroll" clips as "hidden" does on a phone, but its content keeps its own height (Yoga squeezes a
  // "hidden" box's content to the box: a shut fold's to 0, so it had nothing to open to and jumped).
  // The web preview would draw scroll bars.
  fold: { overflow: Platform.OS === "web" ? "hidden" : "scroll" },
  card: { marginHorizontal: 16, marginBottom: 20, padding: 16, gap: 20, borderRadius: 12, borderWidth: 1 },
  label: { fontSize: 14, fontWeight: "500", lineHeight: 20 },
  note: { fontSize: 12, fontWeight: "400" },
  help: { fontSize: 12, fontWeight: "400", lineHeight: 16 },
  // A TextField's corners, so every box in the form is drawn alike.
  rowBox: { borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  choice: { flexDirection: "row", alignItems: "flex-start", gap: 12, padding: 12, borderRadius: 12, borderWidth: 1 },
  radio: { width: 16, height: 16, borderRadius: 8, borderWidth: 1.5, marginTop: 2, alignItems: "center", justifyContent: "center" },
  radioDot: { width: 8, height: 8, borderRadius: 4 },
  radioCentred: { marginTop: 0 },
  tick: { flexDirection: "row", alignItems: "center", gap: 12 },
  tickLine: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 40, paddingHorizontal: 12, paddingVertical: 8 },
  radioLine: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 32 },
  radioText: { flex: 1, fontSize: 14, lineHeight: 20 },
  choiceLabel: { fontSize: 14, fontWeight: "500", lineHeight: 20 },
  tag: { fontSize: 12, fontWeight: "600" },
  tickRoom: { width: 20, height: 20 },
  chosenTick: { width: 20, height: 20, borderRadius: 10, alignItems: "center", justifyContent: "center" },
  add: { alignSelf: "flex-start", minHeight: 32, justifyContent: "center" },
  addText: { fontSize: 14, fontWeight: "500" },
  remove: { width: 38, height: 38, alignItems: "center", justifyContent: "center" },
  notice: { gap: 4, paddingHorizontal: 14, paddingVertical: 12, borderRadius: 10, borderWidth: 1 },
  noticeWithAction: { paddingBottom: 6 },
  noticeTop: { flexDirection: "row", alignItems: "flex-start", gap: 10 },
  noticeTitle: { fontSize: 14, fontWeight: "600" },
});

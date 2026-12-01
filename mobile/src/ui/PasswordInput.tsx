import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from "react";
import { Platform, Pressable, StyleSheet, View, type TextInputProps, type TextStyle, type ViewStyle } from "react-native";

import { useTheme } from "./theme";
import { useT } from "../i18n";
import m from "../i18n/messages/ui";
import { EyeIcon } from "./icons";
import { TextInput } from "./Text";

type Selection = { start: number; end: number };

/**
 * A PASSWORD FIELD WITH AN EYE at its right end — the web's PasswordInput
 * (next-app/components/ui/PasswordInput.tsx): tap it to see what you typed,
 * tap again to hide it. The icon says the state (an open eye shows, a
 * struck-through eye hides), not a colour; purple, the form links' colour, so
 * it reads as clickable.
 *
 * Its name stays "Vis adgangskode" and its checked state (aria-checked) says whether it is
 * on — the web's aria-pressed. Role "togglebutton": TalkBack reads it as a
 * toggle button, "on"/"off"; VoiceOver as a button, "checked"/"unchecked".
 * "switch" would be said as a switch on both, which an eye is not.
 *
 * Toggling keeps the field as it was: Android puts the cursor back at the
 * start when a field's input type changes, and the web preview's field loses
 * focus to the button, so a focused field is focused again and its selection
 * put back. Its font is Inter's file by name (ui/Text), so Android's
 * monospace for passwords never shows. An unfocused field is left alone.
 *
 * HIDDEN WHEN SENT: `sending` is the form's busy flag; the moment it turns
 * on, the password is hidden again, as the web's is on submit.
 */
export const PasswordInput = forwardRef<TextInput, Omit<TextInputProps, "secureTextEntry"> & { sending?: boolean }>(function PasswordInput(
  { style, sending, onFocus, onBlur, onSelectionChange, ...props },
  ref,
) {
  const t = useTheme();
  const tm = useT(m);
  const [shown, setShown] = useState(false);
  const field = useRef<TextInput>(null);
  useImperativeHandle(ref, () => field.current!);
  const focused = useRef(false);
  const selection = useRef<Selection | null>(null);
  // Where the cursor was when the eye was touched (null: the field had no
  // focus), and what the toggle puts back.
  const touched = useRef<Selection | null>(null);
  const restore = useRef<Selection | null>(null);

  useEffect(() => {
    if (sending) setShown(false);
  }, [sending]);
  useEffect(() => {
    const el = field.current;
    const sel = restore.current;
    restore.current = null;
    if (!el || !sel) return;
    el.focus();
    const put = () => {
      if (typeof el.setSelection === "function") el.setSelection(sel.start, sel.end);
      // react-native-web's field is the DOM input itself.
      else (el as unknown as HTMLInputElement).setSelectionRange?.(sel.start, sel.end);
    };
    put();
    // Android can move the cursor to the start once the switch has drawn,
    // after this ran: put it back once more on the next frame, as the web does.
    const frame = requestAnimationFrame(put);
    return () => cancelAnimationFrame(frame);
  }, [shown]);

  const note = () => {
    if (!focused.current) return;
    const end = props.value?.length ?? 0;
    touched.current = selection.current ?? { start: end, end };
  };

  // The field's margins go round the whole, so the eye sits on the field itself.
  const { box, input } = splitMargins(StyleSheet.flatten(style) ?? {});
  return (
    <View style={box}>
      <TextInput
        // A shown password is plain text to the keyboard: no capital first
        // letter, no autocorrect, no suggestions that would learn it — and on
        // Android a keyboard without a suggestion strip, so it does not jump.
        autoCapitalize="none"
        autoCorrect={false}
        spellCheck={false}
        keyboardType={shown && Platform.OS === "android" ? "visible-password" : undefined}
        {...props}
        ref={field}
        secureTextEntry={!shown}
        style={[input, { paddingRight: EYE }]}
        onFocus={(e) => {
          focused.current = true;
          onFocus?.(e);
        }}
        onBlur={(e) => {
          focused.current = false;
          onBlur?.(e);
        }}
        onSelectionChange={(e) => {
          selection.current = e.nativeEvent.selection;
          onSelectionChange?.(e);
        }}
      />
      <Pressable
        accessibilityRole="togglebutton"
        accessibilityLabel={tm.showPassword}
        aria-checked={shown}
        // Read before the press can take focus from the field: on the phone
        // it never does; in the web preview the field is blurred by the time
        // onPressIn comes (50 ms later), but not yet at pointer-down.
        onPointerDown={() => {
          touched.current = null;
          note();
        }}
        onPressIn={note}
        onPress={() => {
          restore.current = touched.current;
          touched.current = null;
          setShown((v) => !v);
        }}
        // 44 wide and the field's height; a one-line field (28 in a settings
        // row) reaches 44 tall with the slop.
        hitSlop={{ top: 8, bottom: 8 }}
        style={styles.eye}
      >
        <EyeIcon color={t.link} off={shown} />
      </Pressable>
    </View>
  );
});

const EYE = 44;

const MARGINS = ["margin", "marginTop", "marginBottom", "marginVertical", "marginHorizontal", "marginLeft", "marginRight", "marginStart", "marginEnd"] as const;

function splitMargins(flat: TextStyle): { box: ViewStyle; input: TextStyle } {
  const box: Record<string, unknown> = {};
  const input: Record<string, unknown> = { ...flat };
  for (const key of MARGINS) {
    if (key in input) {
      box[key] = input[key];
      delete input[key];
    }
  }
  return { box: box as ViewStyle, input: input as TextStyle };
}

const styles = StyleSheet.create({
  eye: { position: "absolute", top: 0, bottom: 0, right: 0, width: EYE, alignItems: "center", justifyContent: "center" },
});

import { useNavigation } from "expo-router";
import { usePreventRemove } from "expo-router/react-navigation";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ActivityIndicator, Alert, Pressable } from "react-native";

import { useTheme } from "./theme";
import { useT } from "../i18n";
import common from "../i18n/messages/common";
import m from "../i18n/messages/ui";
import { isOneStepBack } from "./HeaderBack";
import { Text } from "./Text";
import { HeaderEnd } from "./HeaderButtons";

/**
 * A form screen's save model (spec 2026-09-25 §0.3): **Gem** in the header,
 * disabled until there is something valid to save, a spinner while it saves;
 * leaving with unsaved changes asks "Kassér ændringer?", and leaving while it
 * saves is held until the save is done. Call `close()` after a
 * successful save — it lets the screen go without asking: back, or with `then`,
 * wherever that takes it (a create form replaced by what it made).
 *
 * A screen with steps of its own (Opret gruppe's wizard) passes `back`: a
 * single step back — the header's "‹", Android's back, the swipe — goes to
 * its previous step instead of leaving (and does nothing while it saves:
 * what is being made is the step it goes on to), and `onSave: null` while
 * its own button saves. `pressableClean`: the button works on an untouched
 * form too (a create form whose press says what is missing); leaving one
 * still does not ask.
 */
export function useSaveHeader({ dirty, valid = true, saving, onSave, label, back, pressableClean = false, discardText, onDiscard }: {
  dirty: boolean;
  valid?: boolean;
  saving: boolean;
  /** Null: no button in the header. */
  onSave: (() => void) | null;
  label?: string;
  back?: (() => void) | null;
  pressableClean?: boolean;
  /** The web's own words for the question, where its form has them (the event form's). */
  discardText?: { title: string; body: string; discard: string; keep: string };
  /** Run when the reader discards and leaves: what the form keeps of itself (a draft) goes too. */
  onDiscard?: () => void;
}): { close: (then?: () => void) => void } {
  const navigation = useNavigation();
  const t = useTheme();
  const tm = useT(m);
  const tc = useT(common);
  const shownLabel = label ?? tc.save;
  const [leaving, setLeaving] = useState<(() => void) | null>(null);
  const enabled = (dirty || pressableClean) && valid && !saving;

  useLayoutEffect(() => {
    navigation.setOptions({
      headerRight: () =>
        onSave === null ? null : (
          <HeaderEnd>
            {saving ? (
              <ActivityIndicator color={t.primary} accessibilityLabel={tm.saving} />
            ) : (
              <Pressable
                onPress={onSave}
                disabled={!enabled}
                hitSlop={12}
                accessibilityRole="button"
                accessibilityState={{ disabled: !enabled }}
              >
                <Text style={{ color: enabled ? t.primary : t.subtle, fontSize: 17, fontWeight: "600" }}>{shownLabel}</Text>
              </Pressable>
            )}
          </HeaderEnd>
        ),
    });
  }, [navigation, saving, enabled, onSave, shownLabel, tm, t]);

  // While it saves, nothing is left to discard: the save would land anyway (a
  // create would still make its group). The leave waits for the save, and is
  // asked again once it fails — or is moot once it succeeded and closed.
  const waiting = useRef<Parameters<typeof navigation.dispatch>[0] | null>(null);
  usePreventRemove((dirty || saving || !!back) && !leaving, ({ data }) => {
    if (back && isOneStepBack(data.action)) {
      // Not held for the save, as a leave is: replayed after it, it would close the screen on what it made.
      if (!saving) back();
      return;
    }
    if (saving) {
      waiting.current = data.action;
      return;
    }
    if (!dirty) {
      navigation.dispatch(data.action);
      return;
    }
    const words = discardText ?? { title: tm.discardTitle, body: tm.discardBody, discard: tm.discard, keep: tm.keepEditing };
    Alert.alert(words.title, words.body, [
      { text: words.keep, style: "cancel" },
      {
        text: words.discard,
        style: "destructive",
        onPress: () => {
          onDiscard?.();
          navigation.dispatch(data.action);
        },
      },
    ]);
  });

  useEffect(() => {
    if (saving || leaving || !waiting.current) return;
    const action = waiting.current;
    waiting.current = null;
    navigation.dispatch(action);
  }, [saving, leaving, navigation]);

  // After the guard is down: leaving in the same tick would still hit it.
  useEffect(() => {
    leaving?.();
  }, [leaving]);

  // The first close wins: a second (a double-tapped Gem whose two saves both
  // landed) would leave twice, and take the screen underneath with it.
  return { close: (then) => setLeaving((cur) => cur ?? then ?? (() => navigation.goBack())) };
}

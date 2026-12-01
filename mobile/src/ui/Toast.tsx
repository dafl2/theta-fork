import { createContext, useCallback, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { AccessibilityInfo, Platform, Pressable, StyleSheet, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { useTheme } from "./theme";
import { Text } from "./Text";
import { useScreenReader } from "./useScreenReader";
import { useT } from "../i18n";
import common from "../i18n/messages/common";
import { takeRefusal } from "../verification/gate";
import { NOTICE_MS } from "../../../next-app/lib/notice";

/**
 * One short line at the bottom of the screen for a moment — "Gemt", "Ændringen
 * blev ikke gemt" (spec 2026-09-25 §0.3). One provider for the app
 * (shell/Providers.tsx); a new toast replaces the one showing. VoiceOver reads
 * it out, since it is the only answer a write gets.
 */
/**
 * `onPress`: the toast leads somewhere ("Gemt. Se alle notifikationsindstillinger",
 * OSO-1640), a tap goes there. With a screen reader on, such a toast stays
 * until it is used, closed (the escape gesture, or its Luk action) or replaced:
 * five seconds is not time to find it (WCAG 2.2.1).
 */
type Show = (text: string, onPress?: () => void) => void;
const ToastContext = createContext<Show>(() => {});

/**
 * DOES THE PHONE ITSELF SAY "COPIED"? Android 13 (API 33) and later shows its
 * own confirmation whenever something lands on the clipboard, and Android's
 * guidance is that an app then shows none of its own (Thea, 2026-11-24: two
 * popups for one copy). iOS says nothing, so there ours stays.
 */
export const SYSTEM_SAYS_COPIED = Platform.OS === "android" && typeof Platform.Version === "number" && Platform.Version >= 33;

export function useToast(): Show {
  return useContext(ToastContext);
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const t = useTheme();
  const tc = useT(common);
  const insets = useSafeAreaInsets();
  const screenReader = useScreenReader();
  const reader = useRef(screenReader);
  reader.current = screenReader;
  const [toast, setToast] = useState<{ text: string; onPress?: () => void } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => void (timer.current && clearTimeout(timer.current)), []);
  const show = useCallback<Show>((next, onPress) => {
    // The "det mislykkedes" of a write the server just refused because the account is not verified (OSO-1577):
    // the sheet is the answer. One toast per refusal, and none once another write has gone through (its "Gemt" shows).
    if (takeRefusal()) return;
    if (timer.current) clearTimeout(timer.current);
    setToast({ text: next, onPress });
    AccessibilityInfo.announceForAccessibility(next);
    timer.current = onPress && reader.current ? null : setTimeout(() => setToast(null), NOTICE_MS);
  }, []);
  const close = () => setToast(null);
  // The screen reader turned off while a toast stayed for it: from now on it goes as any other.
  useEffect(() => {
    if (!screenReader && toast && !timer.current) timer.current = setTimeout(() => setToast(null), NOTICE_MS);
  }, [screenReader, toast]);
  return (
    <ToastContext.Provider value={show}>
      {children}
      {toast && (
        // Above the dock (its height plus margin is under 100pt on every phone).
        <View style={[styles.wrap, { bottom: insets.bottom + 96 }]} pointerEvents={toast.onPress ? "box-none" : "none"}>
          {toast.onPress ? (
            <Pressable
              onPress={() => {
                close();
                toast.onPress?.();
              }}
              accessibilityRole="link"
              accessibilityActions={[{ name: "dismiss", label: tc.close }]}
              onAccessibilityAction={(e) => e.nativeEvent.actionName === "dismiss" && close()}
              onAccessibilityEscape={close}
              style={[styles.toast, { backgroundColor: t.text }]}
            >
              <Text style={[styles.text, { color: t.bg, textDecorationLine: "underline" }]}>{toast.text}</Text>
            </Pressable>
          ) : (
            <View style={[styles.toast, { backgroundColor: t.text }]}>
              <Text style={[styles.text, { color: t.bg }]}>{toast.text}</Text>
            </View>
          )}
        </View>
      )}
    </ToastContext.Provider>
  );
}

const styles = StyleSheet.create({
  wrap: { position: "absolute", left: 16, right: 16, alignItems: "center" },
  toast: { borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, maxWidth: 480 },
  text: { fontWeight: "500", fontSize: 15 },
});

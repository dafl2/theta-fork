import { useSyncExternalStore } from "react";
import { AccessibilityInfo, Platform } from "react-native";

import { useTheme } from "./theme";

/**
 * The phone's Gråtoner and its more-contrast setting (Android's high-contrast
 * text, iOS's Øg kontrast), read once for the whole app and kept up to date:
 * a bar opening asks nothing, so its edge is there from its first frame.
 */
let grey = false;
let contrast = false;
const listeners = new Set<() => void>();
const set = (g: boolean, c: boolean) => {
  if (g === grey && c === contrast) return;
  grey = g;
  contrast = c;
  listeners.forEach((l) => l());
};
let started = false;
const start = () => {
  // react-native-web has no isGrayscaleEnabled: calling it crashed every screen on Expo web (OSO-1272).
  if (started || Platform.OS === "web") return;
  started = true;
  const isContrast = Platform.OS === "android" ? AccessibilityInfo.isHighTextContrastEnabled : AccessibilityInfo.isDarkerSystemColorsEnabled;
  AccessibilityInfo.isGrayscaleEnabled().then((g) => set(g, contrast), () => {});
  isContrast().then((c) => set(grey, c), () => {});
  AccessibilityInfo.addEventListener("grayscaleChanged", (g) => set(g, contrast));
  AccessibilityInfo.addEventListener(Platform.OS === "android" ? "highTextContrastChanged" : "darkerSystemColorsChanged", (c) => set(grey, c));
};
start();
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));

/**
 * True while colour alone no longer sets a thing apart from the page: the
 * phone shows no colour or asks for more contrast, or Udseende's Høj kontrast
 * is on. It needs an edge too.
 */
export function useColourless(): boolean {
  const t = useTheme();
  const phone = useSyncExternalStore(subscribe, () => grey || contrast);
  return phone || t.contrast;
}

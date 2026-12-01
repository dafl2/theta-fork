import * as Haptics from "expo-haptics";
import * as SecureStore from "expo-secure-store";

export { ImpactFeedbackStyle, NotificationFeedbackType } from "expo-haptics";

/**
 * THE APP'S VIBRATIONS (OSO-1188) — every haptic in the app goes through here,
 * as `import * as Haptics from "../ui/haptics"`, so Udseende's Vibrationer
 * switch turns them all off. CI fails on an `expo-haptics` import anywhere
 * else (.github/workflows/ci-mobile.yml).
 *
 * On this phone only: the web cannot vibrate, so there is nothing for the
 * account to carry. SecureStore, as the theme (src/settings/appearance.ts):
 * read synchronously, so the first tap already knows. What the phone itself
 * does (iOS's system haptics, a switch's own click) is the phone's setting.
 */
const KEY = "theta.haptics";
let on: boolean | null = null;

export function hapticsOn(): boolean {
  if (on === null) {
    try {
      on = SecureStore.getItem(KEY) !== "0";
    } catch {
      // The web preview has no SecureStore.
      on = true;
    }
  }
  return on;
}

export function setHapticsOn(next: boolean) {
  on = next;
  try {
    SecureStore.setItem(KEY, next ? "1" : "0");
  } catch {
    // Applied for this run; the next launch starts with them on.
  }
}

export const selectionAsync = () => (hapticsOn() ? Haptics.selectionAsync() : Promise.resolve());

export const impactAsync = (style?: Haptics.ImpactFeedbackStyle) =>
  hapticsOn() ? Haptics.impactAsync(style) : Promise.resolve();

export const notificationAsync = (type?: Haptics.NotificationFeedbackType) =>
  hapticsOn() ? Haptics.notificationAsync(type) : Promise.resolve();

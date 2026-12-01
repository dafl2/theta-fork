import * as SplashScreen from "expo-splash-screen";
import { Platform } from "react-native";

/**
 * ANDROID'S OPENING SCREEN STAYS UNTIL THE FIRST SCREEN IS BUILT (OSO-1457).
 *
 * Android fades it out over 400 ms on its main thread. Let go at the router's
 * first render — the default — the fade ran while that same thread built the
 * feed's views, so it froze twice for ~70 ms and the feed popped in halfway
 * (Thea's recording, 2026-11-06). Held until the first screen has its content
 * (`releaseSplash`), the fade runs on an idle thread over a finished screen.
 *
 * Released by the first screen's content showing — every content screen goes
 * through `useLoadGate` (ui/Loading.tsx), so a start from a tapped
 * notification too; by the login and offline screens; and at the latest after
 * `LONGEST_MS`, so a slow network gets the screen's own loader instead.
 * iOS keeps the router's own timing.
 */
const LONGEST_MS = 2000;

let held = false;

export function holdSplash() {
  if (Platform.OS !== "android") return;
  held = true;
  SplashScreen.preventAutoHideAsync().catch(() => {});
  setTimeout(releaseSplash, LONGEST_MS);
}

/** The first screen has its content: after the frame that mounts it, the fade. */
export function releaseSplash() {
  if (!held) return;
  held = false;
  requestAnimationFrame(() => SplashScreen.hide());
}

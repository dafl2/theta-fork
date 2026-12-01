import { requireOptionalNativeModule } from "expo";
import { useEffect } from "react";

/**
 * THE APP TURNS WITH THE PHONE (WCAG 1.3.4, OSO-1339). app.json still says
 * portrait: it is what a build installs with, and changing it means a new
 * store build. expo-screen-orientation, already in the build for the lightbox
 * (OSO-1235), lifts that lock at runtime on both platforms (iOS lists
 * landscape in UISupportedInterfaceOrientations for exactly this), so the
 * whole app turns from an update. The phone's own rotation lock still wins.
 * A build from before the module has none (importing the package would throw
 * there): it stays portrait, as before.
 */
export function useTurnsWithPhone() {
  useEffect(() => {
    if (!requireOptionalNativeModule("ExpoScreenOrientation")) return;
    const so = require("expo-screen-orientation") as typeof import("expo-screen-orientation");
    so.unlockAsync().catch(() => {});
  }, []);
}

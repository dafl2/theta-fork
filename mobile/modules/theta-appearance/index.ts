import { requireOptionalNativeModule } from "expo";

/**
 * The opening screen in the app's own theme (Android 12+). Android draws it
 * before any of the app's code runs, from the night mode it keeps for the app
 * — the phone's, unless the app has told it otherwise. `setNightMode` tells
 * it Udseende's choice, so the NEXT cold start opens in it.
 *
 * iOS has no such setting: its launch screen follows the phone's Lys / Mørk.
 * Null there, on the web (`pnpm web`), in Expo Go and on builds before it.
 */
type ThetaAppearance = {
  setNightMode(scheme: "light" | "dark" | "system"): void;
};

export default requireOptionalNativeModule<ThetaAppearance>("ThetaAppearance");

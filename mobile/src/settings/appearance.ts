import * as SecureStore from "expo-secure-store";
import { createContext, createElement, useContext, useSyncExternalStore, type ReactNode } from "react";
import { AccessibilityInfo, Appearance, Platform } from "react-native";

import ThetaAppearance from "../../modules/theta-appearance";

/**
 * THE THEME CHOICE — Udseende's System / Lys / Mørk (spec 2026-09-25 §2.4).
 *
 * Stored twice, as on the web (next-app/lib/appearance.ts): on the phone, so
 * it applies before the first frame and outlives a logout, and on the account
 * (`me.theme`), which a phone whose own copy differs adopts after sign-in
 * (`adoptAccountTheme`). SecureStore rather than cache.ts's files: those live
 * in the caches directory the OS may purge, and its synchronous read lets the
 * choice apply before the first frame.
 *
 * Applied with `Appearance.setColorScheme`, which every `useColorScheme()` —
 * `useTheme()`, the navigation theme, the login gate — then follows; web pages
 * through the bootstrap (bridge.ts `bootstrapScript`). Android 12+ is told it
 * too, for the opening screen it draws before the app runs
 * (modules/theta-appearance): at every start as well, so a choice made before
 * this build reaches it.
 */
export type ThemeChoice = "system" | "light" | "dark";

const KEY = "theta.theme";
let current: ThemeChoice = "system";

/**
 * At startup, before the first render (app/_layout.tsx): the theme, the rest
 * of Udseende (below), and the phone's own accessibility settings.
 */
export function applyStoredAppearance() {
  try {
    const stored = SecureStore.getItem(KEY);
    if (stored === "light" || stored === "dark") current = stored;
    const size = SecureStore.getItem(LOOK_KEYS.textSize);
    look = derive({
      ...look,
      textSize: isTextSize(size) ? size : "normal",
      boldText: SecureStore.getItem(LOOK_KEYS.boldText) === "1",
      highContrast: SecureStore.getItem(LOOK_KEYS.highContrast) === "1",
    });
  } catch {
    // The web preview has no SecureStore: the system's scheme, the defaults.
  }
  apply();
  followThePhone();
}

export function themeChoice(): ThemeChoice {
  return current;
}

export function isThemeChoice(value: unknown): value is ThemeChoice {
  return value === "system" || value === "light" || value === "dark";
}

/** The account's theme, when it differs from this phone's (app/_layout.tsx). */
export function adoptAccountTheme(theme: unknown) {
  if (isThemeChoice(theme) && theme !== current) setThemeChoice(theme);
}

/**
 * A web page already open keeps the theme it loaded with until its next load:
 * no tab root is a WebView any more, and a pushed page is short-lived.
 */
export function setThemeChoice(choice: ThemeChoice) {
  current = choice;
  apply();
  try {
    SecureStore.setItem(KEY, choice);
  } catch {
    // Applied for this run; the next launch starts from the system's.
  }
}

function apply() {
  // Android's own first, so "System" is read from the phone, not from the app's last choice.
  try {
    ThetaAppearance?.setNightMode(current);
  } catch {
    // The opening screen keeps the phone's scheme.
  }
  try {
    Appearance.setColorScheme(current === "system" ? "unspecified" : current);
  } catch {
    // react-native-web (the preview) has no override.
  }
}

/**
 * THE REST OF UDSEENDE — Tekststørrelse (OSO-1243), Ekstra tydelig tekst
 * (OSO-1244), Høj kontrast (OSO-1245) — stored and adopted like the theme
 * (`me.textSize` / `boldText` / `highContrast`, `adoptAccountLook`).
 *
 * Unlike the theme there is no platform override to hand them to, so they are
 * a small store: `LookProvider` (app/_layout.tsx) reads it once with
 * `useSyncExternalStore` and hands it down by context, and `Text`
 * (src/ui/Text.tsx) and `useTheme()` (src/ui/theme.ts) read the context. One
 * subscription for the app, not one per Text; a change re-renders what reads
 * it, with no reload.
 *
 * The two switches FOLLOW THE PHONE too: on if the switch is on OR the phone
 * asks for it. React Native 0.86 offers, per platform:
 * - iOS: Fed tekst (`isBoldTextEnabled`, `boldTextChanged`) and Forøg
 *   kontrast (`isDarkerSystemColorsEnabled`, `darkerSystemColorsChanged`).
 * - Android: Tekst med høj kontrast (`isHighTextContrastEnabled`,
 *   `highTextContrastChanged`). Android's own bold text is not exposed.
 * What the phone turns on is not written to the account: it is the phone's.
 */
export type TextSize = "small" | "normal" | "large" | "larger";
export const TEXT_SIZES: readonly TextSize[] = ["small", "normal", "large", "larger"];
/**
 * On top of the phone's own text size. The steps started as the web's
 * (next-app/lib/appearance.ts `TEXT_PERCENT`), but the app's Normal and Lille
 * sit a notch smaller (OSO-1464): phone text at 100% read a size too big next
 * to the web. Stor and Større are still the web's.
 */
export const TEXT_SCALE: Record<TextSize, number> = { small: 0.85, normal: 0.95, large: 1.15, larger: 1.3 };

export function isTextSize(value: unknown): value is TextSize {
  return TEXT_SIZES.includes(value as TextSize);
}

/** The person's three choices on this phone. */
export type LookChoices = { textSize: TextSize; boldText: boolean; highContrast: boolean };

export type Look = LookChoices & {
  /** The phone asks for bold text / more contrast. */
  phoneBold: boolean;
  phoneContrast: boolean;
  /** What is in effect: the text factor, and each switch OR the phone. */
  scale: number;
  bold: boolean;
  contrast: boolean;
};

const LOOK_KEYS: Record<keyof LookChoices, string> = {
  textSize: "theta.textSize",
  boldText: "theta.boldText",
  highContrast: "theta.highContrast",
};

function derive(base: LookChoices & { phoneBold: boolean; phoneContrast: boolean }): Look {
  return {
    textSize: base.textSize,
    boldText: base.boldText,
    highContrast: base.highContrast,
    phoneBold: base.phoneBold,
    phoneContrast: base.phoneContrast,
    scale: TEXT_SCALE[base.textSize],
    bold: base.boldText || base.phoneBold,
    contrast: base.highContrast || base.phoneContrast,
  };
}

export const DEFAULT_LOOK: Look = derive({ textSize: "normal", boldText: false, highContrast: false, phoneBold: false, phoneContrast: false });

let look = DEFAULT_LOOK;
const listeners = new Set<() => void>();

function change(next: Partial<LookChoices & { phoneBold: boolean; phoneContrast: boolean }>) {
  if (Object.entries(next).every(([k, v]) => look[k as keyof Look] === v)) return;
  look = derive({ ...look, ...next });
  for (const listener of listeners) listener();
}

/** The look now, outside React (bridge.ts's web pages, `interFace`'s default). */
export function getLook(): Look {
  return look;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** One of the three, on this phone at once (the account is the screen's to write). */
export function setLookChoice<K extends keyof LookChoices>(key: K, value: LookChoices[K]) {
  change({ [key]: value });
  try {
    SecureStore.setItem(LOOK_KEYS[key], typeof value === "boolean" ? (value ? "1" : "0") : String(value));
  } catch {
    // Applied for this run.
  }
}

/** The account's choices, where it has made one that differs from this phone's (app/_layout.tsx). */
export function adoptAccountLook(account: { textSize?: unknown; boldText?: unknown; highContrast?: unknown }) {
  if (isTextSize(account.textSize) && account.textSize !== look.textSize) setLookChoice("textSize", account.textSize);
  if (typeof account.boldText === "boolean" && account.boldText !== look.boldText) setLookChoice("boldText", account.boldText);
  if (typeof account.highContrast === "boolean" && account.highContrast !== look.highContrast) setLookChoice("highContrast", account.highContrast);
}

function followThePhone() {
  const bold = (on: boolean) => change({ phoneBold: on });
  const contrast = (on: boolean) => change({ phoneContrast: on });
  try {
    if (Platform.OS === "ios") {
      AccessibilityInfo.isBoldTextEnabled().then(bold, () => {});
      AccessibilityInfo.addEventListener("boldTextChanged", bold);
      AccessibilityInfo.isDarkerSystemColorsEnabled().then(contrast, () => {});
      AccessibilityInfo.addEventListener("darkerSystemColorsChanged", contrast);
    } else if (Platform.OS === "android") {
      AccessibilityInfo.isHighTextContrastEnabled().then(contrast, () => {});
      AccessibilityInfo.addEventListener("highTextContrastChanged", contrast);
    }
  } catch {
    // Not offered here: the switches alone decide.
  }
}

const LookContext = createContext<Look>(DEFAULT_LOOK);

/** Around the whole app, the login included (app/_layout.tsx). */
export function LookProvider({ children }: { children: ReactNode }) {
  const value = useSyncExternalStore(subscribe, getLook);
  return createElement(LookContext.Provider, { value }, children);
}

export function useLook(): Look {
  return useContext(LookContext);
}

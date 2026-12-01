import * as SecureStore from "expo-secure-store";
import { Platform, Settings } from "react-native";

import { isLocale, type Locale } from "./core";

/**
 * THE LANGUAGE CHOSEN ON THIS PHONE (OSO-1605, Niels 2026-11-26). A phone set
 * to another language than Danish is asked once, at the first launch and
 * before the login: Dansk, or the one other language Theta has for it
 * (`offeredLocale`). The answer is kept here, in SecureStore as the theme is
 * (src/settings/appearance.ts), and the login screens speak it. Signed in, the
 * account's `me.locale` wins; an account with none is given this one once
 * (app/_layout.tsx), so the web, mail and push follow it. A Danish phone is
 * never asked and stays Danish.
 */
const KEY = "theta.locale";

/**
 * The phone's first language, as a lowercase code ("en", "kl"); null when it
 * cannot be read. On iOS from the person's own list (Indstillinger › Generelt
 * › Sprog), not `Intl`: Hermes takes iOS's current locale there, whose
 * language is matched against the app's own localisations, and the app
 * declares none, so a Danish phone could read as English. Android's `Intl`
 * is the phone's default locale.
 */
export function phoneLanguage(): string | null {
  try {
    const list = Platform.OS === "ios" ? Settings.get("AppleLanguages") : null;
    const tag = Array.isArray(list) && typeof list[0] === "string" ? list[0] : Intl.DateTimeFormat().resolvedOptions().locale;
    return tag.split(/[-_]/)[0]?.toLowerCase() || null;
  } catch {
    return null;
  }
}

/** Beside Dansk: Kalaallisut on a Greenlandic phone, English on any other; null on a Danish phone (or one that cannot be read), which is not asked. */
export function offeredLocale(language: string | null): Locale | null {
  if (language === null || language === "da") return null;
  return language === "kl" ? "kl" : "en";
}

/** The answer given on this phone, or null when it has not been asked (or is Danish). */
export function phoneLocale(): Locale | null {
  try {
    const stored = SecureStore.getItem(KEY);
    return isLocale(stored) ? stored : null;
  } catch {
    // The web preview has no SecureStore.
    return null;
  }
}

/**
 * THE FIRST LAUNCH ONLY (Niels): a phone that was signed in before it was ever
 * asked (an install from before OSO-1605) is past it, and a later logout does
 * not ask. Nothing is written to the account, and its login stays Danish.
 */
const PAST_KEY = "theta.firstLaunchPast";
let past: boolean | null = null;

export function pastFirstLaunch(): boolean {
  if (past === null) {
    try {
      past = SecureStore.getItem(PAST_KEY) === "1";
    } catch {
      past = false;
    }
  }
  return past;
}

export function markPastFirstLaunch() {
  if (pastFirstLaunch()) return;
  past = true;
  try {
    SecureStore.setItem(PAST_KEY, "1");
  } catch {
    // Past it for this run.
  }
}

export function setPhoneLocale(locale: Locale) {
  try {
    SecureStore.setItem(KEY, locale);
  } catch {
    // Used for this run; the next launch asks again.
  }
}

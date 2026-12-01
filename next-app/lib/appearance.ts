/**
 * THEME — the Udseende page's device settings (OSO-347); the rest of them
 * (text size, bold text, high contrast) are further down.
 *
 * STORED TWICE, THE WAY THE LANGUAGE IS. This device keeps its copy in
 * `localStorage`, which an inline boot script in `app/layout.tsx` reads to put
 * a class on the root element before first paint, rather than flashing the
 * wrong theme and correcting it. The account keeps `users.theme` (`PATCH
 * /me`), which `ThemeSync` adopts on a device whose copy differs — a new
 * browser, or one whose site data was cleared.
 *
 * ITS NEIGHBOUR USED TO BE A CONTRAST SETTING (OSO-304), removed in OSO-636.
 * The two secondary-text greys it raised are simply the defaults now — the
 * accessibility review measured the opt-in as the only state that passed AA,
 * which makes it not a preference. `app/globals.css` carries the numbers.
 */

export const THEME_STORAGE_KEY = "theta-theme";
export const THEME_VALUES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEME_VALUES)[number];
/** The class Tailwind's `dark` variant is keyed on (`@custom-variant` in globals.css). */
export const THEME_DARK_CLASS = "dark";

export function isTheme(value: unknown): value is Theme {
  return isOneOf(THEME_VALUES, value);
}

function isOneOf<T extends string>(values: readonly T[], value: unknown): value is T {
  return values.includes(value as T);
}

/**
 * The stored theme, or `"system"`.
 *
 * `localStorage` THROWS FROM THE ACCESSOR ITSELF in a browser set to block
 * site data, before `getItem` is reached — the shape every other reader in
 * this app already uses (`lib/hooks/useDraft.ts`, `ProfileCompletionNudge`,
 * `InstallPrompt`). This control lived without the guard until OSO-304's
 * review pointed out that it crashed the whole page for exactly the reader
 * the contrast setting beside it had been added for.
 */
export function readTheme(): Theme {
  try {
    const stored = localStorage.getItem(THEME_STORAGE_KEY);
    return isOneOf(THEME_VALUES, stored) ? stored : "system";
  } catch {
    return "system";
  }
}

export function rememberTheme(value: Theme): void {
  try {
    localStorage.setItem(THEME_STORAGE_KEY, value);
  } catch {
    // The class is still applied; the choice lasts this page load.
  }
  for (const listener of listeners) listener(value);
}

/**
 * Told every remembered theme — so the Udseende page lights the right option
 * when `ThemeSync` adopts the account's while it is open. The value is passed,
 * not re-read: storage that throws would read back `system`.
 */
const listeners = new Set<(value: Theme) => void>();

export function onThemeChange(listener: (value: Theme) => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Puts the theme's class on the root element — what the stylesheet reads. */
export function applyTheme(value: Theme): void {
  const dark = value === "dark" || (value === "system" && window.matchMedia("(prefers-color-scheme: dark)").matches);
  document.documentElement.classList.toggle(THEME_DARK_CLASS, dark);
}

/**
 * THE REST OF UDSEENDE — Tekststørrelse (OSO-1243), Ekstra tydelig tekst
 * (OSO-1244) and Høj kontrast (OSO-1245) — stored and adopted as the theme is
 * (`users.textSize` / `boldText` / `highContrast`), and put on the root
 * element by the same boot script, so they hold before first paint and on the
 * logged-out pages too.
 *
 * - The text size is the ROOT FONT SIZE, so everything measured in rem —
 *   text, buttons, spacing — grows together, like zoom. As a percentage, so
 *   it stays relative to the browser's own size setting.
 * - Bold text is a class that moves every weight one step up (globals.css).
 * - High contrast is a class over the colour tokens (globals.css), put on
 *   when this switch is on OR the browser asks for more contrast
 *   (`prefers-contrast: more`). Browsers have no signal for bold text.
 *
 * The app writes the same keys into its web pages (mobile/src/bridge.ts).
 */
export const TEXT_SIZE_KEY = "theta-text-size";
export const TEXT_SIZES = ["small", "normal", "large", "larger"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];
/** The root font size per step, in per cent (the app has the same steps as factors). */
export const TEXT_PERCENT: Record<TextSize, number> = { small: 90, normal: 100, large: 115, larger: 130 };
export const BOLD_TEXT_KEY = "theta-bold-text";
export const BOLD_TEXT_CLASS = "bold-text";
export const HIGH_CONTRAST_KEY = "theta-high-contrast";
export const HIGH_CONTRAST_CLASS = "high-contrast";
export const MORE_CONTRAST_QUERY = "(prefers-contrast: more)";

export interface Look {
  textSize: TextSize;
  boldText: boolean;
  highContrast: boolean;
}
export const DEFAULT_LOOK: Look = { textSize: "normal", boldText: false, highContrast: false };

export function isTextSize(value: unknown): value is TextSize {
  return isOneOf(TEXT_SIZES, value);
}

/** This device's choices; the defaults where storage is empty or blocked. */
export function readLook(): Look {
  try {
    const size = localStorage.getItem(TEXT_SIZE_KEY);
    return {
      textSize: isTextSize(size) ? size : "normal",
      boldText: localStorage.getItem(BOLD_TEXT_KEY) === "1",
      highContrast: localStorage.getItem(HIGH_CONTRAST_KEY) === "1",
    };
  } catch {
    return DEFAULT_LOOK;
  }
}

/** Stores and applies a change, and tells the open Udseende page. */
export function rememberLook(change: Partial<Look>): void {
  const look = { ...readLook(), ...change };
  try {
    localStorage.setItem(TEXT_SIZE_KEY, look.textSize);
    localStorage.setItem(BOLD_TEXT_KEY, look.boldText ? "1" : "0");
    localStorage.setItem(HIGH_CONTRAST_KEY, look.highContrast ? "1" : "0");
  } catch {
    // Applied below all the same; the choice lasts this page load.
  }
  applyLook(look);
  for (const listener of lookListeners) listener(look);
}

const lookListeners = new Set<(look: Look) => void>();

export function onLookChange(listener: (look: Look) => void): () => void {
  lookListeners.add(listener);
  return () => {
    lookListeners.delete(listener);
  };
}

/** Whether the browser asks for more contrast, which turns it on whatever the switch says. */
export function systemContrast(): boolean {
  try {
    return window.matchMedia(MORE_CONTRAST_QUERY).matches;
  } catch {
    return false;
  }
}

/** Calls `listener` when the browser's ask for more contrast changes; returns the unsubscribe. */
export function onSystemContrastChange(listener: () => void): () => void {
  try {
    const query = window.matchMedia(MORE_CONTRAST_QUERY);
    query.addEventListener?.("change", listener);
    return () => query.removeEventListener?.("change", listener);
  } catch {
    return () => {};
  }
}

/** What the boot script does, again: the root's size and classes. */
export function applyLook(look: Look): void {
  const root = document.documentElement;
  root.style.fontSize = look.textSize === "normal" ? "" : `${TEXT_PERCENT[look.textSize]}%`;
  root.classList.toggle(BOLD_TEXT_CLASS, look.boldText);
  root.classList.toggle(HIGH_CONTRAST_CLASS, look.highContrast || systemContrast());
}

/**
 * The colour theme a person chose on Udseende (OSO-347): the values the web
 * (`next-app/lib/appearance.ts`) and Native (`mobile/src/settings/appearance.ts`)
 * offer. `system` is a choice too — follow the device's own setting — and
 * differs from never having chosen (`null` on the account).
 */
export const THEMES = ["light", "dark", "system"] as const;
export type Theme = (typeof THEMES)[number];

/**
 * Udseende's Tekststørrelse (OSO-1243): 90 / 100 / 115 / 130 %. The factors
 * live in the clients, which apply them differently (the web scales the whole
 * page, the app only its text); the account stores the step.
 */
export const TEXT_SIZES = ["small", "normal", "large", "larger"] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

/**
 * Udseende as the account keeps it, beside `locale`: the theme, the text size
 * and two switches, Ekstra tydelig tekst (OSO-1244) and Høj kontrast
 * (OSO-1245). `null` = never chosen, which reads as the default. Each device
 * keeps its own copy too (so it applies before the first paint) and adopts
 * these when they differ.
 */
export interface Appearance {
  theme: Theme | null;
  textSize: TextSize | null;
  boldText: boolean | null;
  highContrast: boolean | null;
}

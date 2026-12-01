/**
 * THETA'S UI LANGUAGES — the part that is neither React nor Next.
 *
 * Every piece of UI text lives in a messages module under `./messages/`, one
 * per area, written with `defineMessages` below: the Danish, the English and
 * the Greenlandic side by side in one object. Danish is the source language
 * and the default; English (British spelling — docs/i18n/glossary.md) and
 * Greenlandic (Kalaallisut — docs/i18n/glossary-kl.md) are translations.
 *
 * A message is a string, or a function when it needs a value or a plural:
 *
 *     export default defineMessages({
 *       da: { save: "Gem", members: (n: number) => (n === 1 ? "1 medlem" : `${n} medlemmer`) },
 *       en: { save: "Save", members: (n) => (n === 1 ? "1 member" : `${n} members`) },
 *       kl: { save: "Toqqoruk", members: (n) => (n === 1 ? "ilaasortaq 1" : `ilaasortat ${n}`) },
 *     });
 *
 * `en` and `kl` are typed FROM `da` (`NoInfer`), so a key missing from any
 * side, an extra key, or a function whose parameters differ is a type error,
 * and the translated functions get their parameter types for free.
 *
 * No library: the whole mechanism is "pick `m[locale]`". ICU syntax, runtime
 * parsing and key strings buy nothing a typed object does not already give,
 * and a function is a better plural rule than a mini-language.
 *
 * This module must stay importable from anywhere — server components, client
 * components, `lib/` helpers, tests — so it touches no React and no Next.
 */

import { tagForCapture } from "./capture";

export const LOCALES = ["da", "en", "kl"] as const;
export type Locale = (typeof LOCALES)[number];

export const DEFAULT_LOCALE: Locale = "da";

/**
 * The cookie that carries the reader's language. The web server reads it to
 * render, and the backend reads it too (same origin, forwarded by the
 * rewrite) — after the signed-in account's `locale`: the cookie speaks for
 * the signed-out and for an account that never chose a language.
 * `lib/i18n/client.tsx` writes it; nothing else does.
 */
export const LOCALE_COOKIE = "theta_locale";

/** How long the reader's choice is kept: a year, renewed whenever it is written. */
export const LOCALE_COOKIE_MAX_AGE = 60 * 60 * 24 * 365;

export function isLocale(value: unknown): value is Locale {
  return (LOCALES as readonly unknown[]).includes(value);
}

/**
 * The BCP 47 tag each locale formats dates and numbers with. `en-GB`, not
 * `en-US`: day-before-month and a 24-hour clock read closer to what a Danish
 * resident is used to, and the glossary chose British English.
 *
 * GREENLANDIC FORMATS AS DANISH, ON PURPOSE. Node's ICU has `kl-GL` data,
 * but Chromium's does not (Chrome 145: `supportedLocalesOf("kl")` is empty
 * and `Intl` silently falls back to en-US, "September 12, 2026", "1,234.5"),
 * so a page rendered on the server in Greenlandic would hydrate in English.
 * Greenland writes numbers and dates the Danish way ("1.234,5", "12.9.2026",
 * a 24-hour clock), and every browser ships `da-DK`, so that tag gives the
 * right shape everywhere and the same shape on both sides. Danish month
 * names are wanted too: the translator decided (2026-10-08) that a standalone
 * Greenlandic date reads exactly like a Danish one ("2. okt. 2026"). Only a
 * month inflected inside a sentence ("Pilersinneqarpoq aggustimi 2025-mi")
 * is Greenlandic, and that comes from the hand-written table in
 * `messages/format.ts` (`fmt.kl.monthYear`), not from `Intl`.
 */
export const INTL_TAG: Record<Locale, string> = { da: "da-DK", en: "en-GB", kl: "da-DK" };

/**
 * THE BROWSER'S FIRST LANGUAGE, from `Accept-Language`: the primary subtag of
 * its first entry ("en", "kl"), lowercase (a browser lists the person's
 * languages in their order, the first at q=1); null with no header (a
 * crawler, curl). It never picks the page's language, which is Danish until
 * the reader chooses: it only decides whether the sign-in pages ask
 * (`offeredLocale`, OSO-1605).
 */
export function firstLanguage(acceptLanguage: string | null | undefined): string | null {
  const lang = acceptLanguage?.split(",")[0].split(";")[0].trim().split("-")[0].toLowerCase();
  return lang && lang !== "*" ? lang : null;
}

/**
 * THE LANGUAGE ASKED ABOUT BESIDE DANSK (OSO-1605): Kalaallisut for a
 * Greenlandic browser, English for any other; null for a Danish one (or
 * none), which is never asked. The app's twin is `offeredLocale` in
 * mobile/src/i18n/phone.ts.
 */
export function offeredLocale(language: string | null): Locale | null {
  if (language === null || language === "da") return null;
  return language === "kl" ? "kl" : "en";
}

/**
 * A messages module's shape. Values are strings or functions returning
 * something renderable — a `.tsx` messages module may return JSX for a
 * sentence with a link or bold word in the middle of it.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- parameters vary per message
type MessageValue = string | ((...args: any[]) => unknown);
export type MessageShape = { readonly [key: string]: MessageValue };

export type Messages<T extends MessageShape> = Readonly<Record<Locale, T>>;

/**
 * `"Gem"` is a `string`, and so is what `(n) => n === 1 ? "medlem" : …`
 * returns — otherwise TypeScript keeps the Danish literals as the TYPE and
 * the English values fail to match it.
 */
type Widen<T> = {
  [K in keyof T]: T[K] extends (...args: infer A) => infer R
    ? (...args: A) => R extends string ? string : R
    : T[K] extends string
      ? string
      : T[K];
};

export function defineMessages<T extends MessageShape>(messages: {
  da: T;
  en: NoInfer<Widen<T>>;
  kl: NoInfer<Widen<T>>;
  klPending?: readonly NoInfer<keyof T & string>[];
}): Messages<Widen<T>> {
  // A capture build photographs the drafts: the screenshots are what the translator reviews.
  if (process.env.NEXT_PUBLIC_I18N_CAPTURE === "1") return tagForCapture({ da: messages.da, en: messages.en, kl: messages.kl } as Messages<Widen<T>>);
  return withKlPending(messages) as Messages<Widen<T>>;
}

/**
 * GREENLANDIC NOBODY HAS REVIEWED IS SHOWN IN DANISH (OSO-1646). We write
 * texts faster than the translator can read them, so a key in `klPending`
 * shows its Danish side to a Greenlandic reader. Its `kl` draft stays in the
 * module for the review tool (oversaet.theta.dk) to show the translator, and
 * the key leaves the list when the translator has approved it. A new or
 * reworded Danish text goes on the list in the same commit.
 */
export function withKlPending<S extends { da: MessageShape; kl: MessageShape; klPending?: readonly string[] }>({
  klPending,
  ...sides
}: S): Omit<S, "klPending"> {
  if (!klPending?.length) return sides;
  const kl: Record<string, MessageValue> = { ...sides.kl };
  for (const key of klPending) kl[key] = sides.da[key];
  return { ...sides, kl };
}

/**
 * A GREENLANDIC CASE ENDING ON A NAME. Greenlandic puts its case endings on
 * a person's or a group's name with a hyphen (`Aviaaja-mut`, "to Aviaaja"),
 * and the ending has two shapes: the bare one after a vowel, and one with an
 * `i` in front after a consonant (`Niels-imut`). Every messages module that
 * inflects a name goes through here, so the vowel class is decided once:
 * y, æ, ø and å count as vowels, which is what a Danish name ending in them
 * sounds like. Names ending in q or k properly take `-up`; that is a
 * reviewer's call (docs/i18n/glossary-kl-review.md), not a rule yet.
 *
 *     klCase(group, "-mut", "-imut")   // to the group
 *     klCase(name, "-p", "-ip")        // the person's …
 *
 * A name that ends in a number goes by how the number is read in Danish:
 * "Budget 2027-mut" (Naja), see `klNum`.
 */
export function klCase(name: string, afterVowel: string, afterConsonant: string): string {
  const digits = /(\d+)$/.exec(name);
  const vowel = digits ? readsWithVowel(Number(digits[1])) : /[aeiouyæøå]$/i.test(name);
  return `${name}${vowel ? afterVowel : afterConsonant}`;
}

/**
 * A DANISH NAME IN THE GENITIVE: "Idas feedback", but "Hans' feedback" — a
 * name that already ends in s, x or z takes only the apostrophe.
 */
export function daGenitive(name: string): string {
  return /[sxz]$/i.test(name) ? `${name}'` : `${name}s`;
}

/**
 * A Greenlandic case ending on a count. The number is read aloud in Danish, so
 * the ending follows the Danish word's last sound: Naja's "48-t" (otteogfyrre)
 * and "13-it" (tretten). `klNum(1234, "-t", "-it")` is "1.234-t".
 */
export function klNum(n: number, afterVowel: string, afterConsonant: string): string {
  return `${n.toLocaleString("da-DK")}${readsWithVowel(n) ? afterVowel : afterConsonant}`;
}

const DA_NUM_VOWEL = "ccvvvcccvvvvcccccccc"; // 0-19: nul, en, to, tre, fire, fem, seks, syv, otte, ni, ti, elleve, tolv, tretten …
const DA_TENS_VOWEL = "  vvvccccc"; // 20-90: tyve, tredive, fyrre, halvtreds, tres, halvfjerds, firs, halvfems ("otteogfyrre" ends as "fyrre")
function readsWithVowel(n: number): boolean {
  const r = n % 100;
  if (n >= 100 && r === 0) return n % 1000 !== 0; // hundrede, but tusind
  return r < 20 ? DA_NUM_VOWEL[r] === "v" : DA_TENS_VOWEL[Math.floor(r / 10)] === "v";
}

/** Outside React, when the locale is already in hand. */
export function translate<T extends MessageShape>(
  messages: Messages<T>,
  locale: Locale,
): T {
  return messages[locale];
}

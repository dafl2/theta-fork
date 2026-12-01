import { createContext, useContext, useEffect, type ReactNode } from "react";

import ThetaLanguage from "../../modules/theta-language";

import { DEFAULT_LOCALE, INTL_TAG, type Locale, type MessageShape, type Messages } from "./core";

export { DEFAULT_LOCALE, INTL_TAG, LOCALES, defineMessages, isLocale, klCase, translate, type Locale } from "./core";

/**
 * THE LOCALE, FOR COMPONENTS. It comes from the signed-in person's `me.locale`
 * (app/_layout.tsx): it changes when a person picks a language, in Udseende
 * here or on the web (`users.locale`). Before the login, and for an account
 * with none, it is the one picked on this phone at its first launch, asked
 * only of a phone not in Danish (OSO-1605, ./phone.ts).
 *
 * The context DEFAULTS TO DANISH, so a screen with no provider renders the
 * Danish it always did.
 */
const LocaleContext = createContext<Locale>(DEFAULT_LOCALE);

export function LocaleProvider({ locale, children }: { locale: Locale; children: ReactNode }) {
  // VoiceOver reads the app in this language too, not the phone's (OSO-1339).
  useEffect(() => ThetaLanguage?.setSpokenLanguage(INTL_TAG[locale]), [locale]);
  return <LocaleContext.Provider value={locale}>{children}</LocaleContext.Provider>;
}

export function useLocale(): Locale {
  return useContext(LocaleContext);
}

/** The tag for `toLocaleString` / `Intl`, in the reader's locale. */
export function useIntlTag(): string {
  return INTL_TAG[useLocale()];
}

/** `const t = useT(messages)` → `t.save`, `t.members(3)`. */
export function useT<T extends MessageShape>(messages: Messages<T>): T {
  return messages[useLocale()];
}

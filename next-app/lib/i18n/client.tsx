"use client";

import { createContext, useCallback, useContext } from "react";
import {
  DEFAULT_LOCALE,
  isLocale,
  LOCALE_COOKIE,
  LOCALE_COOKIE_MAX_AGE,
  type Locale,
  type MessageShape,
  type Messages,
} from "./core";

/**
 * THE LOCALE, FOR CLIENT COMPONENTS.
 *
 * The root layout resolves the locale on the server (`./server.ts`) and hands
 * it to `LocaleProvider`, so the server render and the hydration agree by
 * construction — there is no second opinion on the client to disagree with.
 *
 * The context DEFAULTS TO DANISH, so a component rendered without a provider
 * — every unit test in this app — renders exactly the Danish it rendered
 * before it was converted. That is what lets the conversion change no test.
 */
const LocaleContext = createContext<{ locale: Locale; enabled: boolean }>({
  locale: DEFAULT_LOCALE,
  enabled: false,
});

export function LocaleProvider({
  locale,
  enabled,
  children,
}: {
  locale: Locale;
  /** `THETA_I18N` — whether languages other than Danish are switched on. */
  enabled: boolean;
  children: React.ReactNode;
}) {
  return (
    <LocaleContext.Provider value={{ locale, enabled }}>
      {children}
    </LocaleContext.Provider>
  );
}

export function useLocale(): Locale {
  return useContext(LocaleContext).locale;
}

/** Whether the language setting is offered at all (`THETA_I18N`). */
export function useI18nEnabled(): boolean {
  return useContext(LocaleContext).enabled;
}

/** `const t = useT(messages)` → `t.save`, `t.members(3)`. */
export function useT<T extends MessageShape>(messages: Messages<T>): T {
  return messages[useLocale()];
}


export function writeLocaleCookie(locale: Locale) {
  document.cookie = `${LOCALE_COOKIE}=${locale}; path=/; max-age=${LOCALE_COOKIE_MAX_AGE}; samesite=lax`;
}

/**
 * THE LANGUAGE QUESTION ANSWERED (OSO-1605, `app/login/LanguageQuestion.tsx`):
 * the cookie, and a mark that this browser's language was CHOSEN. A cookie
 * alone cannot say so: earlier builds wrote a guess into it for every
 * visitor. `LocaleSync` gives the language to the next account that signs in
 * here with none of its own, and drops the mark.
 */
export const ANSWERED_KEY = "theta_locale_answered";

export function answerLanguageQuestion(locale: Locale) {
  writeLocaleCookie(locale);
  try {
    localStorage.setItem(ANSWERED_KEY, "1");
  } catch {
    // No storage: the page still speaks it; the account is not given it.
  }
}

const TRIED_KEY = "theta_locale_synced";

/**
 * ADOPT THE ACCOUNT'S LANGUAGE — the one rule, for `LocaleSync` and for every
 * page that signs somebody in (OSO-1166). `adopt(me.locale)` writes the
 * cookie and answers whether the page must load anew to show it; the caller
 * decides which load (reload here, or go on to where it was going).
 *
 * The `sessionStorage` mark gives each language one try per tab, so a
 * browser that refuses the cookie is not reloaded forever. A sign-in sets it
 * BEFORE `GET /me` hears the new language, which is also what keeps
 * `LocaleSync` from reloading the sign-in page under the caller's feet.
 */
export function useAdoptAccountLocale(): (wanted: unknown) => boolean {
  const locale = useLocale();
  const enabled = useI18nEnabled();
  return useCallback((wanted: unknown) => {
    if (!enabled || !isLocale(wanted)) return false;
    if (wanted === locale) {
      // In step, so a later change on another device gets its own try.
      try {
        sessionStorage.removeItem(TRIED_KEY);
      } catch {}
      return false;
    }
    writeLocaleCookie(wanted);
    try {
      if (sessionStorage.getItem(TRIED_KEY) === wanted) return false;
      sessionStorage.setItem(TRIED_KEY, wanted);
    } catch {
      // No mark, no loop guard: no load either. The cookie shows on the next one.
      return false;
    }
    return true;
  }, [enabled, locale]);
}

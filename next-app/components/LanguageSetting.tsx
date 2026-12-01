"use client";

import { useState } from "react";
import { Segmented } from "@/components/ui/Segmented";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { useUpdateMe } from "@/lib/hooks/useProfile";
import { useI18nEnabled, useLocale, useT, writeLocaleCookie } from "@/lib/i18n/client";
import { LOCALES, type Locale } from "@/lib/i18n/core";
import common from "@/lib/i18n/messages/common";

/** Every locale the core knows has a label here, or tsc says so. */
export const LANGUAGE_LABEL = {
  da: "languageDanish",
  en: "languageEnglish",
  kl: "languageGreenlandic",
} as const satisfies Record<Locale, keyof (typeof common)["da"]>;

/**
 * THE LANGUAGE SETTING (docs/i18n/README.md). Absent unless `THETA_I18N` is
 * on, which is how English stays hidden until it is complete.
 *
 * The choice is written to the cookie (this device's pages, and what the
 * backend reads for API errors while signed out) AND to `users.locale` (what
 * the backend reads first for a signed-in request; mail, push, the app, and
 * every other browser — `LocaleSync` adopts it there). If the account write fails
 * the cookie is put back: a device left on English while the account says
 * Danish would be flipped back by `LocaleSync` on the next page anyway, so
 * saying "that did not work" is the honest outcome.
 *
 * A full reload rather than `router.refresh()`: the locale is resolved in the
 * root layout, and every cached query's server-written text (error messages,
 * notification lines) should come back in the new language too.
 */
export function LanguageSetting() {
  return useI18nEnabled() ? <LanguageChooser /> : null;
}

function LanguageChooser() {
  const locale = useLocale();
  const t = useT(common);
  const { data: me } = useMe();
  const updateMe = useUpdateMe();
  const [failed, setFailed] = useState(false);

  async function choose(next: Locale) {
    /**
     * The language on screen may be the Danish default, or a cookie (an
     * earlier build's guess, or this browser's answer before the login) that
     * the account has never stored — so choosing it again still saves it, and
     * only a change of language needs the reload.
     */
    const changes = next !== locale;
    if (!changes && (!me || me.locale === next)) return;
    setFailed(false);
    writeLocaleCookie(next);
    if (me && me.locale !== next) {
      try {
        await updateMe.mutateAsync({ locale: next });
      } catch {
        writeLocaleCookie(locale);
        setFailed(true);
        return;
      }
    }
    if (changes) window.location.reload();
  }

  return (
    <div className="bg-surface rounded-2xl border border-border p-6 shadow-sm">
      <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide mb-4">
        {t.languageHeading}
      </h3>
      <p className="text-sm text-muted-foreground mb-4">{t.languageIntro}</p>
      <Segmented
        radio
        // Choosing reloads the page: an arrow only moves, Enter or Space chooses.
        arrowsSelect={false}
        wrap
        label={t.languageHeading}
        // Each name is in its own language, so it is read in that voice (WCAG 3.1.2).
        options={LOCALES.map((value) => ({ value, label: t[LANGUAGE_LABEL[value]], lang: value }))}
        value={locale}
        onChange={(value) => void choose(value)}
      />
      {failed && (
        <p role="alert" className="mt-3 text-sm text-destructive">
          {t.somethingWentWrongTryAgain}
        </p>
      )}
    </div>
  );
}

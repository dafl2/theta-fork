"use client";

import { useEffect } from "react";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { useUpdateMe } from "@/lib/hooks/useProfile";
import { ANSWERED_KEY, useAdoptAccountLocale, useLocale } from "@/lib/i18n/client";

/**
 * A LANGUAGE CHOSEN ON ANOTHER DEVICE FOLLOWS THE PERSON HERE.
 *
 * Renders nothing. When the account's `locale` differs from the one this page
 * was rendered in, adopt the account's: write the cookie and reload once
 * (`useAdoptAccountLocale` holds the rule and its one-try-per-tab guard).
 */
export function LocaleSync() {
  const adopt = useAdoptAccountLocale();
  const locale = useLocale();
  const { data: me } = useMe();
  const { mutateAsync: updateMe } = useUpdateMe();
  const wanted = me?.locale;
  const signedIn = Boolean(me);

  useEffect(() => {
    if (adopt(wanted)) window.location.reload();
  }, [adopt, wanted]);

  /**
   * AND THE OTHER WAY, ONCE: the language question answered before the login
   * (OSO-1605, `answerLanguageQuestion`) goes onto the first account that
   * signs in here, if it has none (`null`; one that has a language keeps it,
   * and the effect above adopts it). It is the language this page speaks, the
   * cookie's. The mark goes first, so a second render or tab does not write
   * it again; a failed write puts it back for the next page.
   */
  useEffect(() => {
    if (!signedIn) return;
    try {
      if (localStorage.getItem(ANSWERED_KEY) !== "1") return;
      localStorage.removeItem(ANSWERED_KEY);
    } catch {
      return;
    }
    if (wanted !== null) return;
    updateMe({ locale }).catch(() => {
      try {
        localStorage.setItem(ANSWERED_KEY, "1");
      } catch {}
    });
  }, [signedIn, wanted, locale, updateMe]);

  return null;
}

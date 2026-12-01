import { cookies, headers } from "next/headers";
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  firstLanguage,
  isLocale,
  offeredLocale,
  type Locale,
  type MessageShape,
  type Messages,
} from "./core";

/**
 * THE LOCALE, FOR SERVER COMPONENTS, `generateMetadata` AND ROUTE HANDLERS.
 *
 * `THETA_I18N=1` switches languages on. Unset, every request is Danish and
 * the setting is hidden — this is how English stays hidden until it is
 * complete. `cookies()` is read either way (see `getLocaleState`), so no
 * route is prerendered and the flag can be switched on at runtime.
 *
 * With it set: the cookie (the reader's choice), then Danish. THE WEB STARTS
 * IN DANISH (OSO-1605): `Accept-Language` is no longer a guess at the page's
 * language, only the reason a browser whose first language is not Danish is
 * asked once, before the login (`languageToOffer`). A cookie an earlier build
 * guessed and wrote down stays, and keeps speaking for that browser.
 */
export function i18nEnabled(): boolean {
  return process.env.THETA_I18N === "1";
}

export async function getLocaleState(): Promise<{ locale: Locale; enabled: boolean }> {
  /**
   * READ BEFORE THE FLAG IS CHECKED. `cookies()` is what makes a route
   * dynamic; were it read only with the flag on, a `next build` without the
   * flag would prerender pages as static Danish HTML, and switching the flag
   * on at runtime would reach only the routes that happened to be dynamic.
   */
  const jar = await cookies();
  if (!i18nEnabled()) return { locale: DEFAULT_LOCALE, enabled: false };
  const cookie = jar.get(LOCALE_COOKIE)?.value;
  return { locale: isLocale(cookie) ? cookie : DEFAULT_LOCALE, enabled: true };
}

/**
 * THE LANGUAGE QUESTION'S OTHER ANSWER (OSO-1605), or null when this request
 * is not asked: Dansk, or Kalaallisut for a browser whose first language is
 * Greenlandic and English for any other (`offeredLocale`). Asked only of a
 * signed-out browser (no `_t`, as `middleware.ts` tells) that has no language
 * cookie, with `THETA_I18N` on, and never inside the native app's WebView,
 * whose app asks for itself (mobile/src/i18n/phone.ts). Decided here, on the
 * server, so the card comes with the page's first paint.
 */
export async function languageToOffer(): Promise<Locale | null> {
  const jar = await cookies();
  if (!i18nEnabled() || isLocale(jar.get(LOCALE_COOKIE)?.value) || jar.has("_t")) return null;
  const h = await headers();
  if (NATIVE_APP_UA.test(h.get("user-agent") ?? "")) return null;
  return offeredLocale(firstLanguage(h.get("accept-language")));
}

/** `mobile/src/config.ts` `USER_AGENT_SUFFIX`. */
const NATIVE_APP_UA = /\bThetaApp\//;

/**
 * Whether this request comes from inside the app's WebView — told by the
 * user agent the app adds, so the server can mark the page before its first
 * paint (the app's own injected script can land after it on Android).
 */
export async function isNativeAppRequest(): Promise<boolean> {
  return NATIVE_APP_UA.test((await headers()).get("user-agent") ?? "");
}

export async function getLocale(): Promise<Locale> {
  return (await getLocaleState()).locale;
}

/** `const t = await getT(messages)` — the server twin of `useT`. */
export async function getT<T extends MessageShape>(
  messages: Messages<T>,
): Promise<T> {
  return messages[await getLocale()];
}

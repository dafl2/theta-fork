import type { FastifyInstance, FastifyRequest } from "fastify";
import {
  DEFAULT_LOCALE,
  LOCALE_COOKIE,
  isLocale,
  withLocaleResolver,
  type Locale,
} from "../lib/i18n.ts";

/** The language the `theta_locale` cookie chose, if it holds a valid one. */
export function cookieLocale(request: FastifyRequest): Locale | null {
  const cookie = request.cookies?.[LOCALE_COOKIE];
  return isLocale(cookie) ? cookie : null;
}

/**
 * A request's language: the signed-in user's `locale` → the `theta_locale`
 * cookie → Danish (docs/i18n/README.md). Read LAZILY, at `t()` time, so the
 * user the auth hook resolves after this scope is entered still counts.
 *
 * THE ACCOUNT'S CHOICE FIRST. A cookie can be a guess, or a language this
 * browser had before the person chose another on a different device, and
 * Native shares one cookie store with its web tabs: a "da" written there made
 * every server-written line (the notification list) Danish beside Greenlandic
 * native screens. The cookie still speaks for the signed-out and for an
 * account that never chose.
 */
export function requestLocale(request: FastifyRequest): Locale {
  return request.authUser?.locale ?? cookieLocale(request) ?? DEFAULT_LOCALE;
}

/**
 * What a request's scope resolves from. The scope can outlive the request:
 * anything created lazily inside it (the pooled mail transport) keeps this
 * async context forever. So once the response is done the answer is frozen and
 * the request dropped: a later continuation still gets the same locale, and
 * nothing is kept alive by it.
 */
interface LocaleHolder {
  request: FastifyRequest | null;
  locale?: Locale;
}
const holders = new WeakMap<FastifyRequest, LocaleHolder>();

/**
 * Puts every request inside its locale scope. Installed on the ROOT before
 * auth, so every later hook, the handler, the serializer and the error
 * handler run inside it.
 *
 * `run(…, done)`, not `enterWith`: Fastify continues the chain from inside
 * `done`, so the scope covers exactly this request and never leaks into the
 * socket's context (a keep-alive connection serves the next request there).
 * The body parser resumes the chain from a stream event, but Fastify binds
 * that callback to the request's async context itself (content-type-parser's
 * `AsyncResource`), so the scope survives it. test/i18n-locale.test.ts proves
 * all of this over a real socket.
 */
export function installLocale(app: FastifyInstance): void {
  app.addHook("onRequest", (request, _reply, done) => {
    const holder: LocaleHolder = { request };
    holders.set(request, holder);
    withLocaleResolver(
      () => holder.locale ?? (holder.request ? requestLocale(holder.request) : DEFAULT_LOCALE),
      done,
    );
  });
  const freeze = async (request: FastifyRequest) => freezeLocale(request);
  // A response that was sent (or failed to send), and a client that went away.
  app.addHook("onResponse", freeze);
  app.addHook("onRequestAbort", freeze);
}

/**
 * Fixes a request's language as it stands now, for the rest of the request.
 * `adoptSession` calls it before signing somebody in, so a login answers in
 * the language of the page that asked, not the account it just opened.
 */
export function freezeLocale(request: FastifyRequest): void {
  const holder = holders.get(request);
  if (holder?.request) {
    holder.locale = requestLocale(holder.request);
    holder.request = null;
  }
}

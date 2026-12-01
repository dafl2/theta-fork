import { currentLocale, t } from "../../../lib/i18n.ts";
import messages from "../../../messages/interop.ts";
import { BRAND, appUrl, escapeHtml } from "../../mail/templates.ts";

/**
 * The few pages oidc-provider draws itself — the step between an app's
 * "Log ud" and its post-logout page, and a sign-in request that cannot go on.
 * Everything a person decides on (the consent page) is the Next page
 * `/forbind/[uid]`; these only inform, so they are plain server-rendered HTML
 * in the light Theta palette the mail templates already carry (`BRAND`).
 */

function page(title: string, body: string): string {
  return `<!doctype html>
<html lang="${currentLocale()}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} · Theta</title>
<style>
  body { margin: 0; min-height: 100dvh; display: flex; align-items: center; justify-content: center;
         background: ${BRAND.page}; color: ${BRAND.text}; font-family: ${BRAND.font}; padding: 16px; box-sizing: border-box; }
  main { width: 100%; max-width: 384px; background: ${BRAND.card}; border: 1px solid ${BRAND.border};
         border-radius: 16px; padding: 28px; box-shadow: 0 1px 2px rgba(0,0,0,.05); }
  h1 { font-size: 20px; margin: 0 0 12px; }
  p { font-size: 14px; line-height: 1.5; color: ${BRAND.textSecondary}; margin: 0 0 20px; }
  button, a.button { display: block; width: 100%; box-sizing: border-box; text-align: center; padding: 12px;
         font: 600 14px/1.2 ${BRAND.font}; color: #fff; background: ${BRAND.primary}; border: 0;
         border-radius: 12px; cursor: pointer; text-decoration: none; }
  small { display: block; margin-top: 16px; font-size: 12px; color: ${BRAND.textFine}; word-break: break-word; }
</style>
</head>
<body><main>${body}</main></body>
</html>`;
}

/**
 * RP-INITIATED LOGOUT, and why it does not ask. oidc-provider renders a
 * "do you want to sign out?" form here, with an xsrf token, and ends its own
 * session only on the POST. The person already chose "Log ud" in the app, and
 * logging out of the app ends nothing on Theta itself (the `_t` session is
 * Theta's, not the provider's), so there is nothing left to decide: the form
 * submits itself, and the button is there for a browser without script.
 */
export function logoutPage(form: string, clientName: string | undefined): string {
  const m = t(messages);
  const app = clientName ?? m.anApp;
  return page(
    m.logoutTitle,
    `<h1>${escapeHtml(m.logoutTitle)}</h1>
<p>${escapeHtml(m.logoutBody(app))}</p>
${form.replace('<form id="op.logoutForm"', '<form id="op.logoutForm" style="margin:0"').replace(
      "</form>",
      `<input type="hidden" name="logout" value="yes"><button type="submit">${escapeHtml(m.logoutButton)}</button></form>`,
    )}
<script>document.getElementById("op.logoutForm").submit()</script>`,
  );
}

/** Logged out of an app that gave no (registered) place to return to. */
export function loggedOutPage(clientName: string | undefined): string {
  const m = t(messages);
  return page(
    m.loggedOutTitle,
    `<h1>${escapeHtml(m.loggedOutTitle)}</h1>
<p>${escapeHtml(m.loggedOutBody(clientName ?? m.anApp))}</p>
<a class="button" href="${escapeHtml(appUrl("/feed"))}">${escapeHtml(m.backToTheta)}</a>`,
  );
}

/** A sign-in request that cannot go on: the person can only go back to the app. */
export function errorPage(error: string, description: string | undefined): string {
  const m = t(messages);
  const text =
    error === "invalid_request" || error === "invalid_client" || error === "invalid_redirect_uri"
      ? m.errorInvalid
      : error === "session_not_found" || /expired|not found/i.test(description ?? "")
        ? m.errorExpired
        : m.errorOther;
  return page(
    m.errorTitle,
    `<h1>${escapeHtml(m.errorTitle)}</h1>
<p>${escapeHtml(text)}</p>
<a class="button" href="${escapeHtml(appUrl("/feed"))}">${escapeHtml(m.backToTheta)}</a>
<small>${escapeHtml(error)}${description ? `: ${escapeHtml(description)}` : ""}</small>`,
  );
}

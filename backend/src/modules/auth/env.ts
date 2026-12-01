import { config, resetConfig } from "../../config.ts";
import { Problem } from "../../http/problems.ts";
import { reportError } from "../../sentry.ts";
import { t } from "../../lib/i18n.ts";
import authMessages from "../../messages/auth.ts";

/**
 * The auth domain's view of the configuration.
 *
 * There is no second config any more: every variable below is declared and
 * validated once, in `src/config.ts`, which is the one place in `src/` that
 * reads `process.env`. This file is a typed accessor kept because the domain's
 * call sites read better with it — not a parser.
 *
 * (It USED to parse its own environment, because eight domain agents were
 * building against `src/config.ts` in parallel and none of them could edit it.
 * That is over; the schema and the doc comments moved into `src/config.ts` at
 * integration, including the deduplication of `FRONTEND_URL`, which the
 * notifications domain had independently introduced as `THETA_FRONTEND_URL`.)
 */

/**
 * It also used to expose `frontendUrl`, which is how the auth domain came to
 * build emailed links against `FRONTEND_URL` while the notifications domain
 * built its own against `THETA_FRONTEND_URL`. There is one origin and one way
 * to reach it — `appUrl()` in `src/modules/mail/templates.ts` — so the second
 * accessor is gone rather than merely pointed at the same value.
 */

/** Test helper. The cache it clears is `src/config.ts`'s — there is only one. */
export function resetAuthEnv(): void {
  resetConfig();
}

/** The three MitID settings, or null when the feature is not configured. */
export function mitidConfig(): {
  domain: string;
  clientId: string;
  cprHmacSecret: string;
} | null {
  return config().mitid;
}

/**
 * ---------------------------------------------------------------------------
 * A DEPLOYMENT WITHOUT MITID MUST SAY SO — OSO-567
 * ---------------------------------------------------------------------------
 * Production ran from the 2026-08-24 cutover to 2026-08-29 with none of the
 * `IDURA_*` variables set. Every verification answered 501 in five
 * milliseconds, and 501 is the one 5xx `src/http/errors.ts` keeps out of the
 * error log and out of Sentry on purpose — it means "nobody built this route",
 * and burying real faults under a stubbed route table would be worse. So the
 * failure looked exactly like a healthy request until a member wrote in.
 *
 * Missing configuration is not that. It is known the moment the process
 * starts, and it is a fault of ONE environment, which is what the catalogue's
 * `integrationNotConfigured` (422) is for. Two places report it: the boot
 * check below, once, so the alarm fires before anyone tries; and
 * `requireMitidConfig`, per attempt, so the attempts are visible too.
 *
 * ---------------------------------------------------------------------------
 * AND ONE ENVIRONMENT IS ALLOWED TO SAY "I KNOW" — `MITID_OPTIONAL`
 * ---------------------------------------------------------------------------
 * Stage has no Idura account and is not getting one, so it re-fired the alarm
 * above on every redeploy (THETA-APP-9). An alarm that is wrong every time is
 * one people learn to skip, which would cost exactly what OSO-567 bought.
 *
 * `MITID_OPTIONAL` silences the REPORT in both places, and nothing else: the
 * boot log still warns, and the route still answers 422. The variable is an
 * opt-out rather than an environment name on purpose — see its note in
 * `src/config.ts` — so a deployment nobody has waived still shouts.
 */
const MITID_MISSING_MESSAGE =
  "MitID is not configured: IDURA_DOMAIN, IDURA_CLIENT_ID and IDURA_CPR_HMAC_SECRET must all be set";

/** Whether this deployment has declared that it will never have MitID. */
function mitidWaived(): boolean {
  return config().MITID_OPTIONAL;
}

/**
 * Throw-ready config, or the 422 the catalogue reserves for this.
 *
 * The 422 is unconditional; only the Sentry report is waivable. A member who
 * presses "verificér" on a deployment without MitID gets the same answer
 * either way — the waiver is about whether WE are told, not about what THEY
 * see.
 */
export function requireMitidConfig(requestId: string | undefined): NonNullable<
  ReturnType<typeof mitidConfig>
> {
  const cfg = mitidConfig();
  if (cfg) return cfg;
  if (!mitidWaived()) {
    reportError(new Error(MITID_MISSING_MESSAGE), {
      ...(requestId === undefined ? {} : { requestId }),
      where: "mitid-unconfigured",
    });
  }
  throw new Problem("integrationNotConfigured", {
    message: t(authMessages).mitidNotConfigured,
  });
}

/**
 * Call once from the web entry point after the logger exists. Returns whether
 * MitID is on, for the boot line. `reportError` is a no-op without a DSN, so
 * dev boxes and the test suite stay quiet without a flag of their own.
 */
export function checkMitidAtBoot(log: {
  info(msg: string): void;
  warn(obj: object, msg: string): void;
}): boolean {
  if (mitidConfig()) {
    log.info("MitID enabled");
    return true;
  }
  const err = new Error(MITID_MISSING_MESSAGE);
  log.warn(
    { err },
    "MitID DISABLED — POST /me/identity-verification answers 422 integrationNotConfigured",
  );
  // The warn above is unconditional: a boot line is read by whoever is looking
  // at THIS deployment, and it is the thing that answers "why is verification
  // off here?". Only the page-somebody alarm is waivable.
  if (!mitidWaived()) reportError(err, { where: "boot" });
  return false;
}

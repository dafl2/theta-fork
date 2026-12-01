import { config, resetConfig } from "../../config.ts";

/**
 * The notifications domain's view of the configuration: the sender identity,
 * the origin every link is resolved against, and the VAPID keypair.
 *
 * There is no second config any more. Every variable below is declared,
 * documented and validated once, in `src/config.ts` — the one place in `src/`
 * that reads `process.env`. This file is a typed accessor, not a parser.
 *
 * (It USED to parse its own environment, because eight domain agents were
 * building against `src/config.ts` in parallel and none of them owned it. At
 * integration the schema moved across, and `THETA_FRONTEND_URL` was merged with
 * the auth domain's `FRONTEND_URL`: two names for one origin, same default, so
 * an operator who set either would have got mail and push links pointing at
 * different hosts. `FRONTEND_URL` is the surviving name.)
 */

// The kill switch is NOT here. It used to be, because this domain owned a
// transport; it is read in exactly one place now
// (src/modules/mail/transport.ts#deliverEmail) and a second accessor is how a
// second reader gets written.
export interface NotificationsConfig {
  THETA_EMAIL_FROM: string;
  THETA_EMAIL_REPLY_TO: string;
  THETA_VAPID_PUBLIC_KEY: string;
  THETA_VAPID_PRIVATE_KEY: string;
  THETA_VAPID_CONTACT: string;
  THETA_EXPO_PUSH_URL: string;
  THETA_LOCAL_TIME_ZONE: string;
  THETA_DAILY_STATS_HEARTBEAT_URL: string | undefined;
  /** Push is only attempted when a public key is configured. */
  pushEnabled: boolean;
}

export function notificationsConfig(): NotificationsConfig {
  const cfg = config();
  return {
    THETA_EMAIL_FROM: cfg.THETA_EMAIL_FROM,
    THETA_EMAIL_REPLY_TO: cfg.THETA_EMAIL_REPLY_TO,
    THETA_VAPID_PUBLIC_KEY: cfg.THETA_VAPID_PUBLIC_KEY,
    THETA_VAPID_PRIVATE_KEY: cfg.THETA_VAPID_PRIVATE_KEY,
    THETA_VAPID_CONTACT: cfg.THETA_VAPID_CONTACT,
    THETA_EXPO_PUSH_URL: cfg.THETA_EXPO_PUSH_URL,
    THETA_LOCAL_TIME_ZONE: cfg.THETA_LOCAL_TIME_ZONE,
    THETA_DAILY_STATS_HEARTBEAT_URL: cfg.THETA_DAILY_STATS_HEARTBEAT_URL,
    pushEnabled: cfg.pushEnabled,
  };
}

/** Test helper. The cache it clears is `src/config.ts`'s — there is only one. */
export function resetNotificationsConfig(): void {
  resetConfig();
}

// `absoluteUrl()` used to live here, resolving against this domain's own copy
// of the frontend origin. Emailed and pushed links are now built by `appUrl()`
// in src/modules/mail/templates.ts — one function, one variable.

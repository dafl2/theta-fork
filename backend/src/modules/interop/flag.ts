import { config } from "../../config.ts";

/**
 * THE ONE SWITCH for connected apps, the OIDC provider and external
 * verification (`THETA_INTEROP=1`). With it off the interop routes are not
 * registered and the web shows none of their UI — the tables still exist, as
 * every migration runs everywhere, but nothing reads them.
 */
export function isInteropEnabled(): boolean {
  return config().THETA_INTEROP;
}

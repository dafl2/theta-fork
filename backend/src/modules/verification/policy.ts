import { config } from "../../config.ts";
import type { DataContext } from "../../data/context.ts";
import { identityVerificationRepo } from "../../data/index.ts";

/**
 * MANDATORY VERIFICATION (OSO-1577): is the rule on, and does it bind this
 * person?
 *
 * ONE setting, `THETA_VERIFICATION_REQUIRED_FROM` (src/config.ts). Unset,
 * nothing changes. A future date is announced: the clients name it, nothing
 * is refused. Once it is reached, an account that is not verified is
 * read-only: `defineRoute` refuses its writes (src/http/define-route.ts), and
 * the join paths keep what it asked for (`held.ts`).
 *
 * `enforced` is computed per call, not cached with the config: the date
 * passes while the process is running.
 */
export function verificationPolicy(now: number = Date.now()): {
  /** `YYYY-MM-DD`, or null when verification is not mandatory. */
  requiredFrom: string | null;
  enforced: boolean;
} {
  const required = config().verificationRequired;
  if (!required) return { requiredFrom: null, enforced: false };
  return { requiredFrom: required.date, enforced: now >= required.from.getTime() };
}

/**
 * Whether the rule binds `userId` right now: enforced, and they are not
 * verified. Read from the database, not from the request, because the join
 * paths ask it about accounts that have no session yet (an activation, a
 * signup through an invitation). The repository's own, re-exported: the
 * membership writers ask the same question as a backstop.
 */
export function isHeldBack(ctx: DataContext, userId: number): Promise<boolean> {
  return identityVerificationRepo.isHeldBack(ctx, userId);
}

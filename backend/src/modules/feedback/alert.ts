import { config } from "../../config.ts";

/**
 * WHERE OPERATOR MAIL GOES, or `null` for "nowhere".
 *
 * Feedback no longer mails the operator on submission: it waits for the
 * weekday morning mail (`notifications/operator-digest.ts`), which reads the same
 * variable. The illegal-content alert still goes at once and reads it here.
 *
 * NOWHERE IS A SUPPORTED ANSWER, not a misconfiguration to warn about: a dev
 * box, a fork or a preview environment has no operator to tell, and an empty
 * `THETA_FEEDBACK_NOTIFY_TO` is how you say so.
 */
export function feedbackAlertRecipient(): string | null {
  const to = config().THETA_FEEDBACK_NOTIFY_TO.trim();
  return to === "" ? null : to;
}

import { config } from "../../config.ts";
import { withLocale } from "../../lib/i18n.ts";
import {
  buildFeedbackReceivedEmail,
  sendEmail,
  type MailLogger,
} from "../mail/index.ts";

/**
 * Telling the operator that somebody sent feedback.
 *
 * DS4 said this service does not mail on submission, and named the two things
 * that had to be decided before it could: WHO RECEIVES IT, and whether the
 * submitter's own account should trigger it. Both are decided here, in one
 * place, so `POST /feedback` calls a function instead of carrying a policy.
 *
 * Staff submissions are not announced: `users.admin || users.moderator`, the
 * same pair `auth/session.ts` folds
 * into `Viewer.isStaff`, spelled out rather than imported because this module
 * is handed an `AuthUser`, which carries the two booleans and not the fold.
 *
 * The reason is not noise for its own sake: the people who would receive this
 * mail are the people testing the widget, and an alert that mostly reports
 * your own test submissions is an alert you stop reading. A member's feedback
 * is the only kind nobody is already watching for.
 *
 * A failed alert must not fail the submission. By the time this is called the
 * row is COMMITTED and the submitter is owed a
 * 201. `sendEmail` talks to pg-boss on another connection, so it can fail on
 * its own — and if it does, the correct outcome is a logged alert that never
 * went out, not a 500 telling a member their feedback was lost when it was
 * not. This is the one place in the mail path where swallowing is right, and
 * it is right because the mail is FOR US and the error message is TO THEM.
 *
 * The kill switch is not consulted here. `deliverEmail()` is the only thing
 * that reads it (see `mail/transport.ts`), so with mail off the job is queued
 * and dropped at the transport, which is what every other sender does.
 */

/** What this module needs of a request logger. Fastify's satisfies it. */
export interface AlertLogger extends MailLogger {
  error(obj: unknown, msg: string): void;
}

/** The submitter, as `request.optionalUser()` hands them over. */
export interface FeedbackSubmitter {
  name: string | null;
  email: string;
  admin: boolean;
  moderator: boolean;
}

/**
 * Where the alert goes, or `null` for "nowhere".
 *
 * NOWHERE IS A SUPPORTED ANSWER, not a misconfiguration to warn about: a dev
 * box, a fork or a preview environment has no operator to tell, and an empty
 * `THETA_FEEDBACK_NOTIFY_TO` is how you say so.
 */
export function feedbackAlertRecipient(): string | null {
  const to = config().THETA_FEEDBACK_NOTIFY_TO.trim();
  return to === "" ? null : to;
}

/**
 * Queue the "new feedback" alert, unless the submitter is staff or no
 * recipient is configured.
 *
 * Returns whether a message was queued — for the test, and for a caller that
 * wants to log it. Never throws.
 */
export async function notifyFeedbackReceived(
  args: {
    submitter: FeedbackSubmitter;
    message: string | null;
    hasVoice: boolean;
    imageCount: number;
  },
  log?: AlertLogger,
): Promise<boolean> {
  if (args.submitter.admin || args.submitter.moderator) return false;

  const to = feedbackAlertRecipient();
  if (to == null) return false;

  try {
    await sendEmail(
      // An operator alert, to an address and not a member: always Danish.
      withLocale(null, () => buildFeedbackReceivedEmail({
        to,
        submitterName: args.submitter.name,
        submitterEmail: args.submitter.email,
        message: args.message,
        hasVoice: args.hasVoice,
        imageCount: args.imageCount,
      })),
      log,
    );
    return true;
  } catch (error) {
    log?.error({ err: error }, "feedback alert could not be queued");
    return false;
  }
}

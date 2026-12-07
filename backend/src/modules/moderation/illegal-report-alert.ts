import type { DataContext } from "../../data/context.ts";
import type { IllegalContentCategory } from "../../data/content-reports.ts";
import { usersRepo } from "../../data/index.ts";
import { afterCommit } from "../../db/after-commit.ts";
import { withLocale } from "../../lib/i18n.ts";
import { feedbackAlertRecipient } from "../feedback/alert.ts";
import {
  buildIllegalContentReportEmail,
  sendEmails,
  type IllegalReportSubject,
  type MailLogger,
} from "../mail/index.ts";

/**
 * AN ILLEGAL-CONTENT REPORT MAILS THE OPERATOR AT ONCE (OSO-1594).
 *
 * The recipient is the morning mail's (`THETA_FEEDBACK_NOTIFY_TO`), which
 * lists feedback and verification requests: the same person reads both, but
 * this one cannot wait for the morning. The mail carries
 * what kind of content, the category and the queue's address; never the
 * content, the reporter's words or a name.
 *
 * WITH NO OPERATOR SET IT STILL REACHES SOMEBODY: each live site admin gets
 * the same mail instead, as a DM report to the staff does (OSO-1341), and as
 * there never the reporter or the person reported (`involved`).
 *
 * QUEUED AFTER THE COMMIT, so a refused or rolled-back report announces
 * nothing and a filed one announces once. A mail that cannot be queued is
 * reported there and does not fail the report, which is already stored.
 */
export async function notifyIllegalContentReported(
  ctx: DataContext,
  log: MailLogger,
  input: { subject: IllegalReportSubject; category: IllegalContentCategory; involved: (number | null)[] },
): Promise<void> {
  const operator = feedbackAlertRecipient();
  const to =
    operator != null
      ? [operator]
      : (await usersRepo.siteAdminContacts(ctx)).filter((r) => !input.involved.includes(r.id)).map((r) => r.email);
  if (to.length === 0) return;
  // An operator alert, to an address and not a member: always Danish.
  const mails = to.map((address) =>
    withLocale(null, () =>
      buildIllegalContentReportEmail({ to: address, subject: input.subject, category: input.category }),
    ),
  );
  const send = () => sendEmails(mails, log);
  if (!afterCommit(ctx.tx, send)) await send();
}

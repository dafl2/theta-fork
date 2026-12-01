import { afterCommit } from "../../db/after-commit.ts";
import type { DataContext } from "../../data/context.ts";
import { usersRepo } from "../../data/index.ts";
import { withLocale } from "../../lib/i18n.ts";
import { buildStaffDmReportEmail, sendEmails, type MailLogger } from "../mail/index.ts";

/**
 * A DM REPORT TO THETA'S STAFF IS ANNOUNCED BY MAIL (OSO-1341).
 *
 * A report filed where the two share no group has no group admins to ring,
 * and the site admins have no bell for it, so each live site admin gets a
 * short mail in their own language: that a report is waiting, and a link to
 * the queue. NO NAMES AND NO MESSAGE TEXT: a mail leaves Theta and sits in
 * somebody's inbox for ever, and the snapshot is DM text sealed at rest. The
 * reporter and the reported person are left out, as `notifyDmReport` leaves
 * them out of a group's moderators, and as the queue never lists a report
 * about its reader.
 *
 * QUEUED AFTER THE COMMIT: a rolled-back report announces nothing.
 */
export async function notifyStaffDmReport(
  ctx: DataContext,
  log: MailLogger,
  input: { reporterId: number; reportedUserId: number },
): Promise<void> {
  const recipients = (await usersRepo.siteAdminContacts(ctx)).filter(
    (r) => r.id !== input.reporterId && r.id !== input.reportedUserId,
  );
  if (recipients.length === 0) return;
  const mails = recipients.map((r) => withLocale(r.locale, () => buildStaffDmReportEmail({ to: r.email })));
  const send = () => sendEmails(mails, log);
  if (!afterCommit(ctx.tx, send)) await send();
}

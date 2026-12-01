import type { GroupAccessRow } from "../../data/groups.ts";
import { Problem } from "../../http/problems.ts";
import { INTL_TAG, currentLocale, t } from "../../lib/i18n.ts";
import groupMessages from "../../messages/groups.ts";

/**
 * WHAT A SUSPENDED MEMBER IS TOLD — OSO-1105. The rule itself is
 * `canParticipate` in ./access.ts; this is the refusal that goes with it.
 */

/**
 * "22. oktober kl. 11.26", in the request's language, Danish time — with the
 * year when it is not this one, since a suspension may run for 365 days.
 */
export function formatSuspensionEnd(until: Date, now = new Date()): string {
  return new Intl.DateTimeFormat(INTL_TAG[currentLocale()], {
    day: "numeric",
    month: "long",
    ...(until.getUTCFullYear() !== now.getUTCFullYear() && { year: "numeric" }),
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/Copenhagen",
  }).format(until);
}

/**
 * `forbidden`, not a code of its own: the problem codes are an enum on every
 * error response, and the contract gate rightly refuses one addition that
 * touches all of them. The sentence is what tells a suspended member apart
 * from a non-member — "Du skal være medlem" is exactly what they must not
 * be told.
 */
export function suspendedProblem(until: Date): Problem {
  return new Problem("forbidden", {
    message: t(groupMessages).memberSuspended(formatSuspensionEnd(until)),
  });
}

/**
 * The write gate for taking part in a group: `membershipRequired` with the
 * caller's own sentence for somebody who is not a member, `forbidden` with the
 * end date for somebody who is and may not.
 */
export function requireParticipation(access: GroupAccessRow, notMemberMessage: string): void {
  if (access.status !== "active") {
    throw new Problem("membershipRequired", { message: notMemberMessage });
  }
  if (access.suspendedUntil != null) throw suspendedProblem(access.suspendedUntil);
}

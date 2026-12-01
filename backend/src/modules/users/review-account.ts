import type { DataContext } from "../../data/context.ts";
import { eventsRepo, usersRepo } from "../../data/index.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import groupMessages from "../../messages/groups.ts";

/**
 * THE APP-STORE REVIEW ACCOUNT STAYS IN ITS OWN GROUPS (drizzle/0112).
 *
 * Apple's and Google's reviewers sign in with one shared account, and they
 * walked out of the demo group into real ones: joined a public group,
 * commented there, applied to a private one. With `users.review_account` on,
 * the groups the account is already in are its sandbox. Taking part there
 * needs nothing new — posting, commenting, reacting and reporting all ask
 * for an active membership already, and DMs a shared group — so what is
 * refused here is every way IN to somewhere else:
 *
 *   · joining or applying — a first join (`joinGroup`), and the join
 *     button on a row it already has: an invitation, an expulsion, an
 *     expired ban (`PUT /groups/{ref}/membership`)
 *   · a group invitation link, and an emailed invitation
 *   · inviting anybody, admin or not: an emailed invitation, the group's
 *     link, a personal link (`can_invite`)
 *   · a public event, or open sign-up, in its own group — strangers sign up
 *     and join
 *   · answering an event none of its groups hosts — an open public event
 *     takes a stranger's answer, and tells the organiser
 *   · making a group, which real people could then find and join
 *
 * The admin route turns `can_invite` off with the flag and refuses turning it
 * back on, and withdraws the account's pending applications, so no moderator
 * can approve one filed before the switch.
 *
 * BEHIND ALL OF THIS, drizzle/0112's trigger refuses the write itself: a row
 * of a review account cannot become active or pending by any path.
 *
 * Withdrawing is not refused: `not_going` on an event, leaving a group.
 * Reading is not refused: a public group reads the same signed out.
 *
 * A site admin adds the account to a new demo group by turning the flag off,
 * joining, and turning it on again. Once verification is enforced (OSO-1577)
 * the flag is what exempts the account, so with it off the join is held, and
 * dropped when the flag goes back on. Give the account a note-only
 * "Verificeret af Theta" grant (/admin/verificering) before the first such
 * join; the grant keeps it verified while the flag is off.
 */
export async function refuseReviewAccount(ctx: DataContext, userId: number): Promise<void> {
  if (await usersRepo.isReviewAccount(ctx, userId)) throw refusal();
}

/** The event form: refused unless one of the account's groups hosts it. */
export async function refuseReviewAccountOutsideEvent(
  ctx: DataContext,
  userId: number,
  eventId: number,
): Promise<void> {
  if (await reviewAccountOutsideEvent(ctx, userId, eventId)) throw refusal();
}

/** The question itself, for a caller that answers it without a 403. */
export async function reviewAccountOutsideEvent(
  ctx: DataContext,
  userId: number,
  eventId: number,
): Promise<boolean> {
  return (
    (await usersRepo.isReviewAccount(ctx, userId)) &&
    !(await eventsRepo.isActiveMemberOfHost(ctx, eventId, userId))
  );
}

function refusal(): Problem {
  return new Problem("forbidden", { message: t(groupMessages).reviewAccountStaysInItsGroups });
}

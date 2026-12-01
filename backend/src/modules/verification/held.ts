import type { DataContext } from "../../data/context.ts";
import { authRepo, identityVerificationRepo } from "../../data/index.ts";
import { isHeldBack } from "./policy.ts";

/**
 * WHAT AN UNVERIFIED PERSON ASKED FOR IS KEPT, NOT REFUSED (OSO-1577).
 *
 * Once verification is mandatory, somebody unverified cannot become a member
 * or create a group. But following an invitation is often the reason they
 * came, and the fallback to MitID is a video meeting days away, so the intent
 * is remembered server-side (`held_joins`, `held_group_creations`) and run
 * through the ORDINARY path the moment they are verified
 * (`routes/v1/verification-completion.ts`): an approval-required group gets
 * its join request then, and not before.
 *
 * The join routes of an account that exists hold in their own handlers
 * (memberships.ts, invite-links.ts, invites.ts), because each knows which
 * presses change nothing. This file is the part the account-MAKING paths
 * share: an activation that would have turned an open-link signup's `invited`
 * memberships on.
 */

/**
 * The second half of an open-link signup (OSO-409): the proof of the address
 * makes the person a member of the groups whose links they followed. Held
 * back, those memberships stay `invited` (which grants nothing) and a held
 * join is kept for each. `parents`: also join the parents a members-only
 * sub-group's link requires (OSO-1495), for the callers that did.
 */
export async function activateOrHoldLinkJoins(
  ctx: DataContext,
  userId: number,
  opts: { parents: boolean },
): Promise<Array<{ parentGroupId: number; subGroupId: number }>> {
  if (await isHeldBack(ctx, userId)) {
    await identityVerificationRepo.holdLinkInvitedMemberships(ctx, userId);
    return [];
  }
  const parentJoins = opts.parents ? await authRepo.joinLinkParentChains(ctx, userId) : [];
  await authRepo.activateLinkInvitedMemberships(ctx, userId);
  return parentJoins;
}

import type { DataContext } from "../../data/context.ts";
import type { GroupAccessRow } from "../../data/groups.ts";
import { authRepo, groupsRepo, identityVerificationRepo } from "../../data/index.ts";
import { notifyInviteAccepted, notifyMembershipRequested } from "../notifications/producers.ts";
import { audienceAdmits, joinNeedsApproval } from "./access.ts";
import { joinRequirementsFor } from "../interop/verification/rules.ts";
import { onMembershipChanged } from "../interop/verification/membership-changed.ts";
import { refuseReviewAccount } from "../users/review-account.ts";
import { isHeldBack } from "../verification/policy.ts";

/**
 * A FIRST JOIN — somebody with no membership row in the group gets one: active
 * where the group admits anybody, PENDING where it approves its members, and
 * then (only then) its admins hear about the request.
 *
 * `PUT /groups/{ref}/membership` and an event sign-up's "become a member too"
 * (OSO-785, `viaEventId`) both come through here, so a sign-up joins on
 * exactly the join button's terms. The caller has established that no row
 * exists, and has collected the application answers if it asks for them.
 */
export async function joinGroup(
  ctx: DataContext,
  access: Pick<GroupAccessRow, "groupId" | "requiresApproval" | "privacyLevel"> & { parentAdmin?: boolean },
  userId: number,
  opts: { applicationAnswers: Record<string, string> | null; viaEventId?: number | null },
): Promise<"active" | "pending" | "verificationRequired" | "held"> {
  await refuseReviewAccount(ctx, userId);

  /**
   * OSO-1577: verification is mandatory and the joiner is not verified. The
   * join is KEPT and run again once they are (`modules/verification/held.ts`);
   * no row is written now. The join button holds before it gets here; this is
   * for the callers that join as a side effect (an event sign-up's "bliv
   * medlem"), whose own answer is recorded all the same.
   */
  if (await isHeldBack(ctx, userId)) {
    await identityVerificationRepo.holdJoin(ctx, {
      userId,
      groupId: access.groupId,
      kind: "join",
      applicationAnswers: opts.applicationAnswers,
    });
    return "held";
  }

  /**
   * A GROUP THAT REQUIRES A VERIFICATION (contracts §6) is joined by nobody
   * who does not hold it — by this door, whichever caller opened it: the join
   * button, an event RSVP's "bliv medlem", an open sign-up's redemption. It
   * is decided from the JOINER's own verification, which only they can read
   * (`user_verifications_own`), so a caller acting as anybody else fails
   * closed. No row is written; the caller says what that means to its caller
   * (the join route answers `403 verificationRequired` before it gets here,
   * an RSVP still records the answer and simply joins nothing).
   *
   * INVITATIONS ARE NOT GATED, deliberately: redeeming a personal e-mail
   * invite or a group invite link (`authRepo.createMembership` from
   * routes/v1/invites.ts, invite-links.ts and registrations.ts) is the group
   * admin's own choice to let this person in, and the rule does not overrule
   * the admin. Such a membership is manual (`source` NULL) and the rules
   * never take it away.
   */
  const requirement = (await joinRequirementsFor(ctx, [access.groupId])).get(access.groupId);
  if (requirement && !(requirement.satisfied && ctx.viewer.id === userId)) return "verificationRequired";

  const wantsApproval = joinNeedsApproval(access);
  await groupsRepo.insertMembership(ctx, {
    groupId: access.groupId,
    userId,
    status: wantsApproval ? "pending" : "active",
    role: "member",
    joinedAt: wantsApproval ? null : new Date(),
    applicationAnswers: wantsApproval ? opts.applicationAnswers : null,
    viaEventId: opts.viaEventId ?? null,
  });

  // Only an APPLICATION notifies. Joining an open group is not a request and
  // there is nothing for an admin to do about it.
  if (wantsApproval) {
    await notifyMembershipRequested(ctx, { groupId: access.groupId, applicantId: userId });
  } else {
    // A member now: the group's connected apps hear about it (contracts §5).
    await onMembershipChanged(ctx, { groupId: access.groupId, userId, change: "joined", source: "manual" });
  }
  return wantsApproval ? "pending" : "active";
}

/**
 * AN INVITATION TAKEN UP BY ASKING TO JOIN — OSO-1486. An event sign-up's
 * "bliv medlem" for a group the person is invited to (an `invited` row and a
 * pending invitation bound to their account, OSO-1353) lets them straight in,
 * as `PUT /groups/{ref}/membership` does for an invited viewer: no approval
 * queue, no questions, no verification, and the inviter is told. Not into a
 * members-only sub-group whose parent they are outside: that invitation opens
 * by its token, which joins the parents too (OSO-1495). False when there was
 * no such invitation, and nothing was written.
 */
export async function acceptInviteByJoining(
  ctx: DataContext,
  access: GroupAccessRow,
  userId: number,
): Promise<boolean> {
  if (access.status !== "invited" || !audienceAdmits(access)) return false;
  // As `PUT /groups/{ref}/membership`: a join racing this one waits, then
  // finds the row active, so the invitation is accepted (and told) once.
  await groupsRepo.lockMembershipJoin(ctx, access.groupId, userId);
  await refuseReviewAccount(ctx, userId);
  const membership = await groupsRepo.findMembership(ctx, access.groupId, userId);
  if (membership?.status !== "invited" || membership.leftWhileSuspended) return false;
  const invite = await authRepo.findPendingInviteForUser(ctx, access.groupId, userId);
  if (!invite) return false;
  /**
   * OSO-1577: unverified, the invitation is not taken up now. The join is
   * KEPT, and run once they are verified through the join button's path,
   * which lets an invited person straight in (`requestMembership`). Nothing
   * is written, so the caller's own join then finds no membership and holds
   * the same row again.
   */
  if (await isHeldBack(ctx, userId)) {
    await identityVerificationRepo.holdJoin(ctx, { userId, groupId: access.groupId, kind: "join" });
    return false;
  }
  await groupsRepo.updateMembership(ctx, membership.id, { status: "active", joinedAt: new Date() });
  await authRepo.setInviteAccepted(ctx, invite.id, userId);
  await notifyInviteAccepted(ctx, { groupId: access.groupId, inviterId: invite.invitedById, accepterId: userId });
  await onMembershipChanged(ctx, { groupId: access.groupId, userId, change: "joined", source: "manual" });
  return true;
}

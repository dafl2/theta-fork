import type { DataContext } from "../../data/context.ts";
import { groupsRepo } from "../../data/index.ts";

/**
 * LEAVING A GROUP — what `DELETE /groups/{ref}/membership` does, and what the
 * verification rules do when a membership they made stops matching
 * (contracts §6: "according to Theta's convention for leave"). One function,
 * so the rules cannot drift from the button.
 *
 *  - The LAST ADMIN cannot leave (G11), unless a parent-group admin still
 *    administers the group (`parentAdmin`).
 *  - A BANNED row is the ban (OSO-1105): deleting it would be a way back in.
 *  - An EXPELLED row (an expulsion, or a rejected application) is already
 *    "not a member", so there is nothing to leave, and it stays (OSO-1194):
 *    it is what the invite link and the address invitation refuse on, and
 *    deleting it made the person a stranger to both. What is theirs goes:
 *    their application answers. The reason stays; it is the moderators'.
 *  - LEAVING WHILE SUSPENDED keeps a row — `banned` until the suspension would
 *    have ended, with `suspended_until` beside it — so leave-and-rejoin cannot
 *    cut a suspension short. The join route refuses it until then; the hourly
 *    sweep deletes it after.
 *  - Everything else (an active member, a pending application, an invitation)
 *    is the row deleted.
 *
 * The answer says which; the caller decides what each means to its caller.
 * "notFound" is a row that went away (or that RLS would not let us touch)
 * between the read and the write.
 */
export type LeaveOutcome = "left" | "lastAdmin" | "banned" | "notFound";

export interface LeavingMembership {
  id: number;
  groupId: number;
  status: string;
  role: string;
  suspendedUntil: Date | null;
  suspensionReason: string | null;
}

export async function leaveGroup(
  ctx: DataContext,
  membership: LeavingMembership,
  opts: { parentAdmin: boolean },
): Promise<LeaveOutcome> {
  if (membership.status === "active" && membership.role === "admin") {
    const admins = await groupsRepo.countActiveAdmins(ctx, membership.groupId);
    if (admins <= 1 && !opts.parentAdmin) return "lastAdmin";
  }

  if (membership.status === "banned") return "banned";
  if (membership.status === "expelled") {
    const changed = await groupsRepo.updateMembership(ctx, membership.id, {
      applicationAnswers: null,
    });
    return changed ? "left" : "notFound";
  }

  if (membership.status === "active" && membership.suspendedUntil != null) {
    const changed = await groupsRepo.updateMembership(ctx, membership.id, {
      status: "banned",
      bannedUntil: membership.suspendedUntil,
      banReason: membership.suspensionReason,
      // Written, not left: the sweep may have cleared it since the read, and
      // without it the row would read as a ban to restore.
      suspendedUntil: membership.suspendedUntil,
    });
    return changed ? "left" : "notFound";
  }

  return (await groupsRepo.deleteMembership(ctx, membership.id)) ? "left" : "notFound";
}

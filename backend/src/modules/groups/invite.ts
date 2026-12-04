import { hashToken } from "../../auth/tokens.ts";
import { authRepo } from "../../data/index.ts";
import type { DataContext } from "../../data/context.ts";
import { inviteTokenFor, placeholderInviteHash, shortInviteToken } from "../auth/tokens.ts";

/** Why an address may not be invited into the group. Each names a `groupMessages` sentence. */
export type InviteRefusal =
  | "userBanned"
  | "userExpelled"
  | "userAlreadyMember"
  | "userAlreadyInvited"
  | "emailAlreadyInvited";

/**
 * ONE EMAIL INVITATION INTO ONE GROUP: the refusals, the row, its token, and
 * the `invited` placeholder for an address that has an account. Shared by
 * `POST /groups/{ref}/invites`, which turns a refusal into a 422. Notifying
 * and mailing stay with the caller.
 */
export async function inviteByEmail(
  ctx: DataContext,
  input: {
    groupId: number;
    inviterId: number;
    email: string;
    existingUser: { id: number } | null;
    /**
     * May this inviter invite back somebody the group EXPELLED? Admins only
     * (drizzle/0177): a member who may invite must not undo a moderator's
     * decision. Absent = yes, for callers that are admin-only already.
     */
    mayReinviteExpelled?: boolean;
  },
): Promise<{ refused: InviteRefusal } | { refused: null; id: number; createdAt: Date; token: string }> {
  const { groupId, email, existingUser } = input;
  /**
   * EVERY REFUSAL THE LEGACY ROUTE MADE, KEPT. `expelled` is the one prior
   * status an invitation may overwrite, which is why it is the only one that
   * falls through this guard.
   */
  const prior = existingUser
    ? ((await authRepo.findMembership(ctx, existingUser.id, groupId))?.status ?? null)
    : null;
  if (prior === "banned") return { refused: "userBanned" };
  if (prior === "expelled" && input.mayReinviteExpelled === false) return { refused: "userExpelled" };
  if (prior === "active" || prior === "pending") return { refused: "userAlreadyMember" };
  if (prior === "invited") return { refused: "userAlreadyInvited" };
  if (await authRepo.pendingInviteExists(ctx, groupId, email)) {
    return { refused: "emailAlreadyInvited" };
  }

  const invite = await authRepo.createInvite(ctx, {
    groupId,
    invitedById: input.inviterId,
    email,
    userId: existingUser?.id ?? null,
    placeholderHash: placeholderInviteHash(),
  });
  // The token is derived from the id, so the row has to exist first;
  // `token_hash` is NOT NULL, hence the placeholder. Two statements, one
  // transaction: see src/modules/auth/tokens.ts.
  const long = inviteTokenFor(invite.id);
  await authRepo.setInviteTokenHash(ctx, invite.id, hashToken(long));

  if (existingUser) {
    // The membership goes in as `invited`: it grants NOTHING (only `active`
    // does, src/db/visibility.ts) and is what accept flips.
    if (prior === "expelled") {
      await authRepo.reinviteExpelledMembership(ctx, existingUser.id, groupId);
    } else {
      await authRepo.createMembership(ctx, {
        userId: existingUser.id,
        groupId,
        status: "invited",
        role: "member",
      });
    }
  }

  // What travels is the short form (OSO-1218): mail and notification alike.
  return { refused: null, id: invite.id, createdAt: invite.createdAt, token: shortInviteToken(invite.id, long) };
}

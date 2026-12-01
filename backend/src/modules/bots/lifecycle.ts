import type { DataContext } from "../../data/index.ts";
import { authRepo, botsRepo } from "../../data/index.ts";

/** `bot-{groupId}@bots.theta.invalid` — `.invalid` per RFC 2606: guaranteed never a real, deliverable domain. */
function botEmailFor(groupId: number): string {
  return `bot-${groupId}@bots.theta.invalid`;
}

/**
 * Create a group's bot: the account, its (empty) profile, its membership,
 * and the `group_bots` row — in that order, in one transaction, because the
 * later writes reference the account's id. The orchestration lives here
 * rather than in `data/bots.ts` because it spans two repositories
 * (`authRepo` for the account, `botsRepo` for `group_bots`), and
 * repositories do not import each other.
 *
 * `null` on a double-submit — sequential (a second click before the first
 * response lands) or genuinely concurrent, both the same case here: the
 * account's email is deterministic (`botEmailFor`), so two overlapping
 * creates for the same group collide on `users_email_key` before either
 * reaches `group_bots` at all, and `authRepo.createUserIfEmailFree` answers
 * that with `null` rather than throwing — an uncaught conflict would abort
 * this transaction before the caller's own re-read. The caller re-reads with
 * `botsRepo.findGroupBot` either way, exactly `authRepo.createGroupInviteLink`'s
 * shape.
 */
export async function createGroupBot(
  ctx: DataContext,
  input: { groupId: number; name: string; personaText: string; createdById: number },
): Promise<{ id: number; botUserId: number } | null> {
  const account = await authRepo.createUserIfEmailFree(ctx, {
    firstName: input.name,
    lastName: null,
    email: botEmailFor(input.groupId),
    // A bot never signs in: no credential to hold, so no algorithm to lie
    // about — see `NewUser.passwordHash`'s own note.
    passwordHash: null,
    // Required, not the "honest" `false`, despite never confirming an
    // address: `usersRepo.searchUsersPage` (DS13) filters `active = true`
    // unconditionally, and that query backs the @-mention autocomplete. An
    // inactive bot exists but is unmentionable through the actual product
    // UI. Do not "fix" this to `false`.
    active: true,
    isBot: true,
  });
  if (!account) return null;

  await authRepo.ensureProfile(ctx, account.id);

  await authRepo.createMembership(ctx, {
    userId: account.id,
    groupId: input.groupId,
    status: "active",
    role: "member",
    joinedAt: new Date(),
  });

  const created = await botsRepo.insertGroupBot(ctx, {
    groupId: input.groupId,
    botUserId: account.id,
    personaText: input.personaText,
    createdById: input.createdById,
  });

  return created ? { id: created.id, botUserId: account.id } : null;
}

/**
 * AN INVITATION TO A MEMBERS-ONLY SUB-GROUP ALSO JOINS ITS PARENTS — OSO-1495
 *
 * Spec D9 (revised 2026-11-12). A members-only sub-group takes only its
 * parent's members (D4), so an invitation into one, by named invite, open link
 * or signup through either, first makes the invitee a member of every parent
 * that requires: walk up while the level is members-only, stop at the first
 * open one (`app_invite_parent_chain`, drizzle/0146).
 *
 * - The parents' approval and application questions are passed: the
 *   invitation is the authority, as it is for the sub-group itself.
 * - Banned or expelled in any of them refuses the whole accept, before
 *   anything is written: an invitation must not undo a ban.
 * - A pending or invited row turns active and keeps its answers.
 * - Written ROOT FIRST, because `memberships_enforce_parent` checks the
 *   direct parent on every write; the sub-group row is the caller's, last.
 * - Every row remembers the sub-group and the inviter, and the parent's direct
 *   admins get one quiet bell row (`notifyJoinedViaSubGroup`).
 */
import type { FastifyBaseLogger } from "fastify";
import { withData, type DataContext } from "../../data/context.ts";
import { authRepo, groupsRepo } from "../../data/index.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import sharedMessages from "../../messages/shared.ts";
import { onMembershipChanged } from "../interop/verification/membership-changed.ts";
import { notifyJoinedViaSubGroup } from "../notifications/producers.ts";

export type ChainGroup = { id: number; slug: string; name: string };

/** The parents an invitation to `groupId` requires, root first. Empty for a top-level or open group. */
export async function parentChain(ctx: DataContext, groupId: number): Promise<ChainGroup[]> {
  const rows = await groupsRepo.inviteParentChain(ctx, groupId);
  return rows.map((r) => ({ id: r.id, slug: String(r.id), name: r.name }));
}

/** The chain without the groups `userId` is already an effective member of; all of it for nobody. */
export async function missingParents(
  ctx: DataContext,
  groupId: number,
  userId: number | null,
): Promise<ChainGroup[]> {
  const chain = await parentChain(ctx, groupId);
  if (userId == null) return chain;
  const missing: ChainGroup[] = [];
  for (const g of chain) {
    if (!(await groupsRepo.isEffectiveMemberOf(ctx, userId, g.id))) missing.push(g);
  }
  return missing;
}

/**
 * Join the required parents of `groupId`, root first. Returns the ones joined.
 *
 * `announce: false` for a signup, whose transaction has no viewer: a
 * notification needs one (`notifications_insert`), so the route calls
 * `announceAfterSignup` once the account has committed instead.
 */
export async function joinParentChain(
  ctx: DataContext,
  input: {
    groupId: number;
    /**
     * The sub-group's name, for the parents' admins. Given by the caller
     * because the newcomer cannot see a members-only sub-group until the
     * level above it is written, which is after the root's bell row.
     */
    subGroupName?: string;
    userId: number;
    invitedById: number | null;
    announce?: boolean;
  },
): Promise<ChainGroup[]> {
  /**
   * ONE JOIN OF A CHAIN AT A TIME, per person (two tabs, a retried accept, two
   * sibling sub-groups' links at once). Without it both read A as missing and
   * the second INSERT hits the unique key (a 500). Locked root first, the same
   * order everywhere, so two chains sharing a root cannot deadlock.
   */
  for (const g of await parentChain(ctx, input.groupId)) {
    await groupsRepo.lockMembershipJoin(ctx, g.id, input.userId);
  }
  const missing = await missingParents(ctx, input.groupId, input.userId);
  const rows = await Promise.all(missing.map((g) => authRepo.findMembership(ctx, input.userId, g.id)));
  if (rows.some((r) => r?.status === "banned" || r?.status === "expelled")) {
    throw new Problem("forbidden", { message: t(sharedMessages).noAccessToGroup });
  }

  const via = { viaGroupId: input.groupId, invitedById: input.invitedById };
  for (const [i, g] of missing.entries()) {
    if (rows[i]) {
      await authRepo.activateMembership(ctx, input.userId, g.id, via);
    } else {
      await authRepo.createMembership(ctx, {
        userId: input.userId,
        groupId: g.id,
        status: "active",
        joinedAt: new Date(),
        ...via,
      });
    }
    if (input.announce !== false) {
      await announceParentJoin(ctx, {
        parentGroupId: g.id,
        subGroupId: input.groupId,
        userId: input.userId,
        ...(input.subGroupName != null ? { subGroupName: input.subGroupName } : {}),
      });
    }
  }
  return missing;
}

export type ParentJoin = { parentGroupId: number; subGroupId: number; subGroupName?: string; userId: number };

/** The group's apps hear the join (contracts §5), and the parent's admins get their bell row. */
export async function announceParentJoin(ctx: DataContext, join: ParentJoin): Promise<void> {
  await onMembershipChanged(ctx, { groupId: join.parentGroupId, userId: join.userId, change: "joined", source: "manual" });
  await notifyJoinedViaSubGroup(ctx, join);
}

/**
 * AFTER A SIGNUP COMMITTED, under the newcomer's own viewer (as
 * `tellInviterOfActivation`): logged, not thrown, because the person is
 * signed in either way and a lost bell row must not cost them the account.
 */
export async function announceAfterSignup(log: FastifyBaseLogger, joins: readonly ParentJoin[]): Promise<void> {
  for (const join of joins) {
    try {
      await withData({ id: join.userId, isStaff: false }, (ctx) => announceParentJoin(ctx, join));
    } catch (err) {
      log.warn({ err }, "joined_via_sub_group announcement failed");
    }
  }
}

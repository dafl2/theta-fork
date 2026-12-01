import type { DataContext } from "../../../data/context.ts";
import { emitMembershipChange } from "../apps/events.ts";

/**
 * A membership was made or taken away — by the verification rules
 * (contracts §6, `source: "verification"`) or by the person themselves
 * (`source: "manual"`: the join button and every other first join through
 * `modules/groups/join.ts#joinGroup`, coming back through the join route, and
 * the leave route).
 *
 * Every connected app installed in the group with a webhook hears about it
 * (`dk.theta.group.member_joined` / `member_left`, contracts §5 —
 * `modules/interop/apps/events.ts`). Called inside the transaction that made
 * the change, once per change, AFTER the row was written; the delivery is
 * enqueued with `afterCommit`, so a rolled-back change announces nothing.
 * With `THETA_INTEROP` off it does nothing.
 *
 * Only a change to an ACTIVE membership is one: an application that is still
 * pending is not a join, and withdrawing it is not a leave. The callers decide
 * that; this reports what they say.
 */
export interface MembershipChange {
  groupId: number;
  userId: number;
  change: "joined" | "left";
  source: "manual" | "verification";
}

export async function onMembershipChanged(
  ctx: DataContext,
  change: MembershipChange,
): Promise<void> {
  await emitMembershipChange(ctx, change);
}

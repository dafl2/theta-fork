import { groupFeaturesRepo } from "../../data/index.ts";
import type { DataContext } from "../../data/index.ts";
import { Problem } from "../../http/problems.ts";

/**
 * Group bots are an EXPERIMENT, off for every group until an operator turns
 * them on — `group_features(group_id, 'group_bots')`, staff-writable only.
 *
 * 404, NOT 403. A 403 would confirm the feature exists here and refuse it,
 * which is a different and wrong statement: for a group nobody has enabled,
 * the bot surface does not exist at all. It is the same answer `/groups/{ref}`
 * gives for a group you may not see, and it means a group admin browsing the
 * API cannot discover an experiment they were not included in.
 *
 * Called INSIDE the route's own `request.data(...)` transaction, so the flag
 * is read under the caller's RLS in the same transaction as the work it
 * guards — a flag flipped off mid-request cannot leave half the route running
 * against the old answer.
 *
 * NOT applied to `GET /posts/{id}/bot/trace` or `/messages/{id}/bot/trace`.
 * Those already 404 when no trace exists, which is every group that never had
 * the feature; and for a group whose experiment has been wound down, its
 * admins keeping the audit trail of what the bot did is the useful behaviour,
 * not a leak.
 */
export async function requireGroupBotsEnabled(
  ctx: DataContext,
  groupId: number,
): Promise<void> {
  if (!(await groupFeaturesRepo.hasFeature(ctx, groupId, "group_bots"))) {
    throw new Problem("notFound");
  }
}

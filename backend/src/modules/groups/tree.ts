import type { MemberStatus } from "../../data/groups.ts";

/**
 * THE GROUP TREE'S ONE NUMBER — OSO-1375 (spec D2).
 *
 * A group may sit at most this many levels deep: group > undergruppe >
 * under-undergruppe. The database states the same cap in
 * `app_max_group_depth()` (drizzle/0135), the trigger `groups_enforce_depth`
 * refuses anything deeper, and `GET /meta` publishes it as
 * `policy.maxGroupDepth`. `test/subgroups-tree.test.ts` pins that the two
 * agree, so lifting the cap is this constant AND that function, in one PR.
 */
export const MAX_GROUP_DEPTH = 3;


/**
 * The groups a person LOSES between two reads of `memberRowsInSubtree`: an
 * active, pending or invited row that is gone or no longer one of those
 * (the cascade's ban of a suspended member included). `onlyActive` narrows it
 * to the active rows, the ones that were memberships (contracts §5).
 */
export function groupsLost(
  before: Array<{ groupId: number; status: MemberStatus }>,
  after: Array<{ groupId: number; status: MemberStatus }>,
  opts: { onlyActive?: boolean } = {},
): number[] {
  const live = new Set<MemberStatus>(opts.onlyActive ? ["active"] : ["active", "pending", "invited"]);
  const still = new Set(after.filter((r) => live.has(r.status)).map((r) => r.groupId));
  return before.filter((r) => live.has(r.status) && !still.has(r.groupId)).map((r) => r.groupId);
}

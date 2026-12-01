import type { GroupAccessRow } from "../../data/groups.ts";
import { effectiveRole } from "../groups/access.ts";

/**
 * WHO MAY BROADCAST — and why it is NOT `canAdminister`
 *
 * `canAdminister(access)` in modules/groups/access.ts used to return TRUE FOR
 * PLATFORM STAFF, which is `users.admin OR users.moderator`. The database did
 * not agree: `posts_broadcast_insert` (drizzle/0005) admits a row only when
 * `app_is_group_admin(group_id)`, and that function is
 * `effective_memberships.effective_role = 'admin'` with NO staff arm at all
 * (drizzle/0010).
 *
 * So a site MODERATOR gated on `canAdminister` passed every application
 * check, got a `202`, and then had EVERY ONE of the fan-out's inserts refused
 * by the policy — a broadcast row that never produces a post and a progress
 * bar that sticks at 0/N forever, with no error anywhere. That is §1.9's named
 * failure running in reverse. OSO-517 removed the staff arm from
 * `canAdminister`, so the two now agree; this stays its own function because
 * it is the policy's rule restated, and the name says which policy.
 *
 * THE PREDICATE IS THEREFORE `app_is_group_admin`, RESTATED IN TYPESCRIPT AND
 * NOWHERE ELSE. `effectiveRole` is the same rule the `effective_memberships`
 * view computes — an active `admin` membership on this group, or the admin
 * inherited from its parent — so the answer the route gives and the answer the
 * database gives cannot drift.
 *
 * A PLATFORM ADMIN IS NOT EXEMPT EITHER, and that is deliberate rather than an
 * oversight: `posts_broadcast_insert` has no `app_is_platform_admin()` arm, so
 * granting one here would produce exactly the same silent zero-row fan-out one
 * principal further up. Ruling 3 — no ambient superuser — says the same thing
 * from the other direction.
 */
export function canBroadcast(access: GroupAccessRow): boolean {
  return effectiveRole(access) === "admin";
}

/**
 * HANDOFF — `can.broadcast` ON THE GROUP.
 *
 * D11 wants this on the group's own `can` block so a client draws the
 * "massepost" button from the predicate the route enforces. The rule is
 * `canBroadcast(access) && access.parentId === null &&
 * groupsRepo.hasSubGroups(ctx, id)` — the third term is the legacy
 * `assertBroadcastable`'s "somewhere to fan out to", and `hasSubGroups`
 * already exists.
 *
 * It is NOT computed here, and the reason is not laziness: wiring it in means
 * changing `GroupCapabilitiesSchema`, `groupCapabilities()`'s signature (it
 * takes `(access, viewerId)` and would need the group row and a query) and
 * `modules/groups/serialize.ts` — three files owned by two other domains
 * editing the same tree in this batch. A signature change landing in three
 * agents' trees at once is how a merge produces a capability that compiles and
 * is never computed. A predicate written here and called by nobody would be
 * the same defect with better manners, so this is a sentence rather than a
 * function.
 */

/**
 * WHO MAY ADMINISTER THE SITE — ruling O-20, the `staff` guard is too wide
 *
 * `defineRoute`'s `staff` guard is `request.viewer.isStaff`, which
 * `src/auth/plugin.ts` defines as `user.admin || user.moderator`.
 * `app_is_platform_admin()` (drizzle/0005) is `users.admin` ONLY, and every
 * `app_admin_stat_*` function opens with `app_assert_platform_admin()`, which
 * RAISES `42501`.
 *
 * A site MODERATOR therefore passes the route guard and receives a 500 from
 * inside a SECURITY DEFINER function — while `buildMe()` has already told
 * their client `can.administerSite: true`. D11 says a capability that is true
 * must mean the operation succeeds; here it meant a server error.
 *
 * The narrowing is stated here, used by `GET /admin/stats` before it touches
 * any stat function, and `buildMe()` publishes the same predicate. One rule,
 * three call sites, no drift.
 */
export function canAdministerSite(user: {
  admin: boolean;
  moderator: boolean;
}): boolean {
  return user.admin;
}

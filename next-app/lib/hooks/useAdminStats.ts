"use client";

import { useQuery } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";
import { useMe } from "@/lib/hooks/useCurrentUser";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";

/**
 * THE ADMIN DASHBOARD — `GET /admin/stats` (ruling O-20)
 *
 * PLATFORM ADMINS ONLY: `users.admin`, not `moderator` and not a group role.
 * The counts come from SECURITY DEFINER functions that re-assert that in SQL,
 * because a dashboard silently filtered by the reader's own memberships
 * reports confidently wrong numbers, which is worse than an error.
 *
 * Every type here is an ALIAS of the generated document. The five hand-written
 * interfaces this file used to declare — `AdminTotals`, `ActivityDay`,
 * `ActiveUser`, `ActiveGroup`, `ActivePost` — were a second copy of the
 * server's shape that nothing checked; renaming a column server-side left them
 * compiling and the dashboard blank.
 *
 * The row shapes changed with the vocabulary: a group row is a `GroupSummary`
 * rather than `{category_id, name, slug}`, and a user row is a `UserSummary`
 * with an avatar object rather than an `avatar_template`.
 */
type Schemas = components["schemas"];

export type AdminStats = Schemas["AdminStats"];
export type AdminTotals = AdminStats["totals"];
export type ActivityDay = AdminStats["activity"][number];
export type NewUser = AdminStats["newUsers"][number];
export type NewGroup = AdminStats["newGroups"][number];
export type ActiveGroup = AdminStats["mostActiveGroups"][number];

/**
 * THE CAPABILITY GATES THE REQUEST, NOT ONLY THE SCREEN.
 *
 * `app/admin/page.tsx` calls this above its `if (!me?.can.administerSite)`
 * guard, because a hook cannot be conditional — so without an `enabled` here,
 * every non-admin who followed a stale `/admin` link issued a staff-only read
 * and the global `retry: 1` sent the correct 403 a second time. `can` is D11's
 * whole point: it is the SAME predicate `GET /admin/stats` enforces in SQL, so
 * asking it first is not a second implementation of the rule — it is the rule,
 * consulted before spending a round trip on an answer already known.
 *
 * `enabled` is false while `GET /me` is still in flight, so the read starts
 * once, after the answer, rather than racing it.
 */
export function useAdminStats() {
  const { data: me } = useMe();

  return useQuery({
    queryKey: ["v1", "admin-stats"],
    queryFn: async () =>
      dataOf<AdminStats>(await thetaApi.http.GET("/admin/stats", {})),
    enabled: me?.can.administerSite === true,
    // A 403 from a staff-only route is a decision, not a blip. See queryRetry.
    retry: retryUnlessRefused,
    staleTime: 60 * 1000,
  });
}

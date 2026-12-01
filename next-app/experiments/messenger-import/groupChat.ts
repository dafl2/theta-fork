"use client";

import { useQuery } from "@tanstack/react-query";
import type { Group } from "@theta/api-client";
import { thetaApi } from "@/lib/api/theta";

/**
 * "Messenger-import" in the group's admin menu: an admin, in a group with the
 * experiment. The import route answers — 404 with the experiment off, 403 for
 * an admin without a membership (no seat in the chat). Its OWN key, cached and
 * never retried: the side menu and the admin sidebar mount on every page, and
 * a group without the experiment would otherwise ask (and 404) each time.
 */
export function useMessengerNavAvailable(slug: string | null, group?: Group | null): boolean {
  const canAdminister = group?.can.administer ?? false;
  const { data } = useQuery({
    queryKey: ["v1", "group", slug ?? "", "messenger-import", "available"],
    queryFn: async () => {
      const res = await thetaApi.http.GET("/groups/{ref}/messenger-import", { params: { path: { ref: slug ?? "" } } });
      return res.response.ok;
    },
    enabled: canAdminister && !!slug,
    staleTime: 10 * 60 * 1000,
    retry: false,
  });
  return canAdminister && data === true;
}

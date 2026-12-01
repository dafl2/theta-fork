"use client";

import { keepPreviousData, useQuery } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";

export type NearbyGroups = components["schemas"]["NearbyGroups"];

/**
 * NÆRMEST (OSO-1344): the server answers from the viewer's profile area. Theta
 * never sends the device's position. `publicOnly` is Kun offentlige (OSO-1430).
 */
export function useNearGroups(publicOnly = false) {
  return useQuery({
    queryKey: ["v1", "groups-near", publicOnly],
    queryFn: async () =>
      dataOf<NearbyGroups>(
        await thetaApi.http.GET("/groups/near", { params: { query: publicOnly ? { public: "true" as const } : {} } }),
      ),
    placeholderData: keepPreviousData,
  });
}

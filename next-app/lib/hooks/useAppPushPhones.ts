"use client";

import { useQuery } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { thetaApi, pageOf } from "@/lib/api/theta";

type PushSubscriptionRow = components["schemas"]["PushSubscription"];

/**
 * How many phones this account has registered for push through the app
 * (`kind: "expo"`, OSO-826) — the settings page's answer inside the app, where
 * the browser's own push does not exist. Only asked there (`enabled`).
 */
export function useAppPushPhones(enabled: boolean): { loading: boolean; phones: number } {
  const q = useQuery({
    queryKey: ["push-subscriptions", "expo"],
    queryFn: async () =>
      pageOf<PushSubscriptionRow>(
        await thetaApi.http.GET("/me/push-subscriptions", { params: { query: { kind: "expo", limit: 50 } } }),
      ).items.length,
    enabled,
    staleTime: 30_000,
  });
  return { loading: enabled && q.isLoading, phones: q.data ?? 0 };
}

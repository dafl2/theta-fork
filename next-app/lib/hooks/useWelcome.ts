"use client";

import { useEffect, useRef } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { thetaApi, dataOf } from "@/lib/api/theta";
import { retryUnlessRefused } from "./queryRetry";
import { meKey, useMe } from "./useCurrentUser";

type Me = components["schemas"]["Me"];

/**
 * THE WELCOME SCREEN (OSO-974): who invited the newcomer and the groups their
 * link recommends. Read once and kept: the screen must not lose its rows
 * because the newcomer has just joined one of them.
 */
export function useWelcome() {
  return useQuery({
    queryKey: ["v1", "me", "welcome"] as const,
    queryFn: async () =>
      dataOf<components["schemas"]["Welcome"]>(await thetaApi.http.GET("/me/welcome")),
    staleTime: Infinity,
    retry: retryUnlessRefused,
  });
}

/**
 * Stamp the screen as shown the moment it is, so the other client does not
 * show it again (spec §2: once). `Me.welcome` is cleared in the cache FIRST —
 * otherwise "Videre til forsiden" could reach the feed before `/me` was read
 * again, and the feed would send the newcomer straight back here.
 */
export function useMarkWelcomedOnShow() {
  const { data: me } = useMe();
  const queryClient = useQueryClient();
  const seen = useMutation({
    mutationFn: () => thetaApi.http.POST("/me/welcome/seen").then(() => null),
    // A poll that answered between the cache write and the stamp put `true`
    // back; this read is after the stamp.
    // `exact`: the welcome's own key starts with `meKey`, and must not be re-read.
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: meKey, exact: true }),
  });
  const done = useRef(false);
  const mutate = seen.mutate;
  useEffect(() => {
    if (!me?.welcome || done.current) return;
    done.current = true;
    queryClient.setQueryData<Me | null>(meKey, (old) => (old ? { ...old, welcome: false } : old));
    mutate();
  }, [me?.welcome, queryClient, mutate]);
}

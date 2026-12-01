"use client";

import { useQuery } from "@tanstack/react-query";
import type { UserProfile } from "@theta/api-client";
import { thetaApi } from "@/lib/api/theta";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { retryUnlessRefused } from "@/lib/hooks/queryRetry";
import { welcomedByPosts } from "@/lib/welcomePosts";

/**
 * The signed-in member's profile, and the moment their welcome posts stand at
 * in the feed: their sign-up. ON THE SAME QUERY KEY the MitID banner, the
 * profile nudge and the profile page read (`["v1", "user", id]`), so this is
 * no extra request.
 *
 * `settled` is false until the answer is in, so the feed's slot can wait for
 * it instead of painting the old prompts and swapping them out.
 */
export function useWelcomePosts(): {
  profile: UserProfile | undefined;
  /** The sign-up time, when the welcome posts apply; `null` when they don't. */
  at: string | null;
  settled: boolean;
} {
  const { data: user, isLoading: userLoading } = useCurrentUser();
  const { data: profile, isLoading } = useQuery({
    queryKey: ["v1", "user", user?.id],
    queryFn: () => thetaApi.user(user!.id),
    enabled: !!user,
    staleTime: 5 * 60 * 1000,
    retry: retryUnlessRefused,
  });
  const at = profile && welcomedByPosts(profile.createdAt) ? profile.createdAt : null;
  return { profile, at, settled: !userLoading && !isLoading };
}

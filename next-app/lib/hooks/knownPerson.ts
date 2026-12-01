import type { QueryClient } from "@tanstack/react-query";
import type { UserSummary } from "@theta/api-client";
import type { Membership } from "./useMembers";
import { knownInLists } from "./knownInLists";

export type KnownPerson = Pick<UserSummary, "name" | "avatar">;

/**
 * A PERSON THIS BROWSER HAS ALREADY READ (2026-10-23): their name and face
 * from a profile read before (the page's, or a profile card's — both under
 * `["v1", "user", id]`), else from a group's member list. Only what is in
 * memory: no request, so a profile opened from a list has its top at once.
 */
export function knownPerson(queryClient: QueryClient, userId: number): KnownPerson | null {
  for (const query of queryClient.getQueryCache().findAll({ queryKey: ["v1", "user", userId] })) {
    const profile = query.state.data as KnownPerson | undefined;
    if (profile?.avatar) return { name: profile.name, avatar: profile.avatar };
  }
  const member = knownInLists<Membership>(queryClient, ["v1", "members"], (m) => Number(m.user?.id) === userId);
  return member ? { name: member.item.user.name, avatar: member.item.user.avatar } : null;
}

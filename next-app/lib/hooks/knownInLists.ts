import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * A ROW THE READER HAS ALREADY SEEN (2026-10-23): the first item `match` picks
 * in any paged list cached under `prefix` — a feed, a list of groups or
 * events — with when that list was read. A page opened from the row starts
 * from it, so it is there at once instead of behind the loader, and counts as
 * read when the list was, so a stale copy is read again behind it.
 */
export function knownInLists<T>(
  queryClient: QueryClient,
  prefix: QueryKey,
  match: (item: T) => boolean,
): { item: T; updatedAt: number } | null {
  for (const query of queryClient.getQueryCache().findAll({ queryKey: prefix })) {
    const data = query.state.data as { pages?: { items?: T[] }[] } | undefined;
    for (const page of data?.pages ?? []) {
      const item = page.items?.find(match);
      if (item) return { item, updatedAt: query.state.dataUpdatedAt };
    }
  }
  return null;
}

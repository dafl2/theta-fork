import type { QueryClient, QueryKey } from "@tanstack/react-query";

/**
 * A ROW THE READER HAS ALREADY SEEN (2026-10-23) — the web's
 * `lib/hooks/knownInLists.ts`: the first row `match` picks in any paged list
 * cached under `prefix` (`{ rows }` pages, this app's convention), with when
 * that list was read. A screen opened from the row starts from it, so it is
 * there at once, and counts as read when the list was, so a stale copy is
 * read again behind it.
 */
export function knownInLists<T>(
  qc: QueryClient,
  prefix: QueryKey,
  match: (row: T) => boolean,
): { row: T; updatedAt: number } | null {
  for (const query of qc.getQueryCache().findAll({ queryKey: prefix })) {
    const data = query.state.data as { pages?: { rows?: T[] }[] } | undefined;
    for (const page of data?.pages ?? []) {
      const row = page.rows?.find(match);
      if (row) return { row, updatedAt: query.state.dataUpdatedAt };
    }
  }
  return null;
}

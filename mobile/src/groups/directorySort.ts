import type { DirectorySort } from "./api";

/** Udforsk grupper's orders, the default first (OSO-1430: Anbefalet replaced Mest aktive). */
export const SORTS: DirectorySort[] = ["recommended", "largest", "newest", "nearest"];

/**
 * A link's order: the web writes Nærmest as `naermest` (next-app/lib/grupperUrl.ts).
 * An old `favourite` (Mest aktive, gone with OSO-1430) and anything unknown is
 * the default, Anbefalet. Its own file, with no React Native, so
 * `scripts/check-groups.cjs` can load it.
 */
export function sortOfLink(raw: string | undefined): DirectorySort {
  if (raw === "naermest") return "nearest";
  return SORTS.includes(raw as DirectorySort) ? (raw as DirectorySort) : "recommended";
}

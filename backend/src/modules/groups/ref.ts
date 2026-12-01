/**
 * `{ref}` — A GROUP ADDRESSED BY ID OR BY SLUG (spec D8)
 *
 * `/api/v1/groups/gnf` and `/api/v1/groups/1487` are the same group. That is
 * what kills the twelve by-slug -> id -> request waterfalls the survey found,
 * and `useGroupBySlug` with them, without making a mutable string the identity:
 * the numeric id stays canonical in every BODY, and only the PATH is
 * polymorphic.
 *
 * THE DISAMBIGUATION IS A DATABASE INVARIANT, NOT A HEURISTIC HERE.
 * `groups_slug_not_numeric` (drizzle/0012) forbids an all-digit slug, so
 * `^\d+$` means "this is an id" with no fallback query and no order-dependent
 * resolution. Without that constraint this function would have to try both and
 * pick, and which group `/groups/1487` meant would depend on the order it
 * tried them in.
 *
 * It lives in `src/modules/` and not in `src/data/` because it touches no
 * table: every exported function in the repository layer takes a
 * `DataContext` first, precisely so that "forgetting the viewer" is
 * unrepresentable (test/chokepoint.test.ts), and a pure parser has no viewer
 * to forget.
 */

export type GroupRef = { kind: "id"; id: number } | { kind: "slug"; slug: string };

/** `null` for anything that cannot address a group at all. */
export function parseGroupRef(raw: string): GroupRef | null {
  const ref = raw.trim();
  // The upper bound is the slug column's practical limit; a longer segment is
  // a probe, not an address.
  if (ref.length === 0 || ref.length > 200) return null;
  if (/^[0-9]+$/.test(ref)) {
    const id = Number(ref);
    return Number.isSafeInteger(id) && id > 0 ? { kind: "id", id } : null;
  }
  return { kind: "slug", slug: ref };
}

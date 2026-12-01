import type { GroupCount, GroupLocationFacetRow } from "../../data/groups.ts";

/**
 * THE LOCATION FACET, CACHED — because the aggregate cannot be made cheap
 *
 * `GET /group-locations` is PUBLIC, unauthenticated and unlimited, and the
 * query behind it is a full aggregate over `groups`: every row has to be
 * grouped before `LIMIT` can apply, so paging does not reduce the work, it
 * multiplies it. Measured against theta_port (47,514 groups, 589 facet rows),
 * warm, `EXPLAIN ANALYZE`:
 *
 *     with SUM(GREATEST(app_group_member_count(id), fb_member_count))  ~800 ms
 *     without it (that column had no reader — §2.14)                   ~305 ms
 *     served from this cache                                             ~0 ms
 *
 * Deleting the column was the first and larger half: 500 ms of the 800 was
 * 47k SECURITY DEFINER `app_group_member_count()` calls computing a number
 * nothing in `next-app` or `packages/api-client` reads (`GroupExploreMapInner`
 * still consumes the legacy `/theta/groups/locations` shape, and the hover
 * card takes `memberCount` from the drill-down).
 *
 * The 305 ms that remain are a sequential scan of `groups` that no index can
 * remove: `groupListed` is an `OR` of two EXISTS, so the predicate is not
 * sargable, and the aggregate is over the whole table by construction. That
 * leaves the third option §2.14's finding names — a cache with a STATED TTL.
 *
 * WHAT IS CACHED, AND WHY THE KEY IS THE VIEWER
 * The facet is computed under `groupListed`, which is viewer-dependent in
 * exactly one way: a SKJULT group is counted for its own members and for
 * nobody else. So the key is `(viewerId, parentId)` — `anon` for the
 * anonymous viewer, which is the ONE entry that carries the entire
 * unauthenticated attack surface the finding is about.
 *
 * THE WHOLE FACET IS CACHED, NOT A PAGE. 589 rows is a few tens of kilobytes,
 * and caching the page would mean one query per page — the "~10 s of database
 * work to draw one map" the finding measured. The keyset is applied to the
 * cached array instead, which is pure and cannot disagree with the SQL
 * ordering because it is the same comparison written once (`facetAfter`).
 *
 * STALENESS IS BOUNDED BY `TTL_MS` AND BY INVALIDATION. Every write in
 * `src/data/groups.ts` that can move a facet — create, update (a group's
 * location or privacy), delete — calls `forgetGroupLocationFacets()`, so the
 * TTL is the bound for the one thing invalidation cannot see: a MEMBERSHIP
 * change that puts a viewer inside a secret group. That viewer's own entry can
 * be up to TTL_MS stale about their own secret groups, which is a count, on a
 * map, about groups they just joined.
 *
 * NOTHING AUTHORIZATION-SENSITIVE CROSSES A KEY. An entry holds counts
 * computed FOR THAT VIEWER and is only ever served back to that viewer id.
 */

/** 60 seconds. Stated, not tuned: a map's counts do not need to be live. */
export const TTL_MS = 60_000;

/**
 * The number of viewer/parent combinations kept. Plain insertion-order
 * eviction, as `src/modules/media/cache.ts` uses and for the same reason: the
 * entries are interchangeable and the working set turns over on its own.
 */
const MAX_ENTRIES = 512;

/**
 * Searches have their OWN room, so a run of them — every prefix typed, or a
 * script cycling terms on this public endpoint — evicts other searches and
 * never the plain map's entries (above all `anon:any:`, the one the header
 * is about).
 */
const MAX_SEARCH_ENTRIES = 256;

/** A cache of one kind of answer, with its plain and its searched room apart. */
function rooms<V>() {
  const plain = new Map<string, { value: V; expiresAt: number }>();
  const searched = new Map<string, { value: V; expiresAt: number }>();
  const roomFor = (q: string) => (q.trim() === "" ? { map: plain, max: MAX_ENTRIES } : { map: searched, max: MAX_SEARCH_ENTRIES });
  return {
    get(viewerId: number | null, parentId: number | null | undefined, q: string, scope: FacetScope = {}): V | null {
      const key = keyFor(viewerId, parentId, q, scope);
      const { map } = roomFor(q);
      const hit = map.get(key);
      if (!hit) return null;
      if (hit.expiresAt <= Date.now()) {
        map.delete(key);
        return null;
      }
      return hit.value;
    },
    set(viewerId: number | null, parentId: number | null | undefined, q: string, value: V, scope: FacetScope = {}): void {
      const { map, max } = roomFor(q);
      const key = keyFor(viewerId, parentId, q, scope);
      // A key already here is refreshed, not a newcomer: it makes no room,
      // and moves to the back of the line.
      if (map.has(key)) map.delete(key);
      else if (map.size >= max) {
        const oldest = map.keys().next();
        if (!oldest.done) map.delete(oldest.value);
      }
      map.set(key, { value, expiresAt: Date.now() + TTL_MS });
    },
    clear(): void {
      plain.clear();
      searched.clear();
    },
  };
}

/**
 * A SEARCHED FACET (`?q=`) IS CACHED TOO, under its own key: the map walks the
 * facet a page at a time, and uncached that was the whole search once per page
 * — 1.2–1.4 s for "har" on dev (2026-10-26), against ~200 ms once. It is never
 * bigger than the unsearched facet. The search is matched case-blind
 * (`groupSearchMatch`), so "Strik" and "strik" are one entry.
 */
function keyFor(
  viewerId: number | null,
  parentId: number | null | undefined,
  q: string,
  { hasPoint, publicOnly }: FacetScope,
): string {
  const parent =
    parentId === undefined ? "any" : parentId === null ? "top" : String(parentId);
  // `?hasPoint=` (OSO-1342) and `?public=true` (OSO-1430) filter the groups
  // counted, so they are part of the key: the plain answer and a filtered one
  // must never share an entry. They sit before `q`, which is free text and may
  // contain colons.
  const point = hasPoint === undefined ? "" : hasPoint ? "pin" : "nopin";
  const privacy = publicOnly ? "public" : "";
  return `${viewerId ?? "anon"}:${parent}:${point}:${privacy}:${q.trim().toLowerCase()}`;
}

/** The filters besides `parent` and `q` that change which groups are counted. */
export interface FacetScope {
  hasPoint?: boolean | undefined;
  publicOnly?: boolean | undefined;
}

const facets = rooms<GroupLocationFacetRow[]>();
/** `GET /group-count`'s answers (`countListedGroups`), on the same terms as the facets they count. */
const counts = rooms<GroupCount>();

/** The cached facet for this viewer, scope and search, or null when it must be read. */
export function cachedGroupLocationFacets(
  viewerId: number | null,
  parentId: number | null | undefined,
  q = "",
  scope: FacetScope = {},
): GroupLocationFacetRow[] | null {
  return facets.get(viewerId, parentId, q, scope);
}

export function rememberGroupLocationFacets(
  viewerId: number | null,
  parentId: number | null | undefined,
  rows: GroupLocationFacetRow[],
  q = "",
  scope: FacetScope = {},
): void {
  facets.set(viewerId, parentId, q, rows, scope);
}

export function cachedGroupCount(
  viewerId: number | null,
  parentId: number | null | undefined,
  q = "",
  scope: FacetScope = {},
): GroupCount | null {
  return counts.get(viewerId, parentId, q, scope);
}

export function rememberGroupCount(
  viewerId: number | null,
  parentId: number | null | undefined,
  count: GroupCount,
  q = "",
  scope: FacetScope = {},
): void {
  counts.set(viewerId, parentId, q, count, scope);
}

/**
 * Drop everything.
 *
 * TWO CALLERS, AND BOTH ARE REAL — this sentence used to name a test-harness
 * call that did not exist, which is worse than naming none: the suite
 * truncates every table between test FILES while this cache is process-local
 * module state in a single-fork run, so the facet endpoint answered one file's
 * counts against the next file's empty database for up to `TTL_MS`.
 *
 *   * every `groups` write that can move a facet — create, update (location or
 *     privacy), delete — in src/data/groups.ts;
 *   * `test/setup-file.ts`, after `truncateAll()`, which is now true.
 *
 * NOT INVALIDATED BY: a membership change (that is what the TTL bounds, see
 * the header) and a write that bypasses `groupsRepo` — `test/factories.ts`
 * inserts through the admin connection, so a test that seeds groups after
 * reading the endpoint must clear this itself.
 *
 * WHOLESALE AND NOT PER KEY, because one group changing its location or
 * privacy moves the counts for an unknown set of viewers — there is no key to
 * compute. Rebuilding costs one query per viewer who asks next.
 */
export function forgetGroupLocationFacets(): void {
  facets.clear();
  counts.clear();
}

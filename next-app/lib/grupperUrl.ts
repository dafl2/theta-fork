import type { GroupListSort } from "@/lib/hooks/useGroups";
import { routeBefore } from "@/lib/routeHistory";

/**
 * WHAT `/grupper`'S ADDRESS HOLDS — enough to send the link and get the same
 * page: the view, the search, the sort, and on the map where it is and what is
 * open on it (Thea, 2026-10-23).
 *
 *     /grupper?view=map&q=strik&sort=largest&offentlige=1&at=55.4700,11.7900,11&place=postnummer:4100
 *
 * A value at its default is left out, so plain `/grupper` stays plain. The
 * page REPLACES the history entry as these change rather than adding one, so
 * the back button leaves the page instead of stepping back through filters.
 *
 * Two older addresses still open: `?kort=1` is the map view (Native's group
 * directory links to it), and `?location=<token>` — the place filter the map's
 * markers used to link to — is the map with that place open. So does an old
 * `?sort=favourite` ("Mest aktive", gone with OSO-1430): it reads as the
 * default, Anbefalet, which is what the server now serves it as anyway.
 *
 * `?offentlige=1` is Kun offentlige (OSO-1430): only public groups, in the
 * grid and on the map alike, whatever the order.
 */

/** The directory's orders: the server's, and "nearest", which is its own route (`GET /groups/near`) and never `GET /groups`' `sort`. */
export type DirectorySort = GroupListSort | "nearest";

export type GrupperView = "grid" | "map";

export interface MapAt {
  lat: number;
  lng: number;
  zoom: number;
}

/** What is open on the map: a place's list, or a group's card. */
export type MapOpen = { place: string } | { group: number } | null;

export interface GrupperUrlState {
  view: GrupperView;
  q: string;
  sort: DirectorySort;
  /** Kun offentlige: only groups with public privacy (`public=true`). */
  publicOnly: boolean;
  at: MapAt | null;
  open: MapOpen;
}

export const DEFAULT_SORT: DirectorySort = "recommended";
const SORTS: readonly GroupListSort[] = ["recommended", "largest", "newest"];
/** The address says `naermest`; no position is ever written to it. */
const NEAREST_PARAM = "naermest";

function readAt(raw: string | null): MapAt | null {
  if (!raw) return null;
  const [lat, lng, zoom] = raw.split(",").map(Number);
  if (![lat, lng, zoom].every((n) => Number.isFinite(n))) return null;
  return { lat: lat!, lng: lng!, zoom: Math.round(zoom!) };
}

export function readGrupperUrl(params: URLSearchParams): GrupperUrlState {
  const rawSort = params.get("sort");
  const sort = rawSort === NEAREST_PARAM ? "nearest" : (rawSort as GroupListSort | null);
  const group = Number(params.get("group"));
  const place = params.get("place") ?? params.get("location");
  return {
    view: params.get("view") === "map" || params.get("kort") === "1" || place ? "map" : "grid",
    q: params.get("q") ?? "",
    sort: sort === "nearest" || (sort && SORTS.includes(sort)) ? sort : DEFAULT_SORT,
    publicOnly: params.get("offentlige") === "1",
    at: readAt(params.get("at")),
    open: place ? { place } : Number.isSafeInteger(group) && group > 0 ? { group } : null,
  };
}

/**
 * The query string for a state, `?…` or "". The map's position and what is
 * open on it are written in the map view only — in the grid they would
 * describe a map nobody is looking at.
 */
export function writeGrupperUrl(state: GrupperUrlState): string {
  const out = new URLSearchParams();
  if (state.view === "map") out.set("view", "map");
  if (state.q.trim() !== "") out.set("q", state.q.trim());
  if (state.sort !== DEFAULT_SORT) out.set("sort", state.sort === "nearest" ? NEAREST_PARAM : state.sort);
  if (state.publicOnly) out.set("offentlige", "1");
  if (state.view === "map" && state.at) {
    out.set("at", `${state.at.lat.toFixed(4)},${state.at.lng.toFixed(4)},${state.at.zoom}`);
  }
  if (state.view === "map" && state.open) {
    if ("place" in state.open) out.set("place", state.open.place);
    else out.set("group", String(state.open.group));
  }
  // `,` and `:` are left readable — `at=55.47,11.79,11`, `place=postnummer:4100`
  // — they need no escaping in a query value.
  const qs = out.toString().replace(/%2C/gi, ",").replace(/%3A/gi, ":");
  return qs ? `?${qs}` : "";
}

/**
 * The last query the page wrote itself (`?…` or ""). Next keeps
 * `useSearchParams` in step with `replaceState`, so the page tells its own
 * writes from a link followed to `/grupper` while on it, which starts it over.
 */
let lastWritten: string | null = null;
export function noteGrupperUrlWritten(qs: string): void {
  lastWritten = qs;
}
export function grupperUrlWasWritten(qs: string): boolean {
  return lastWritten !== null && lastWritten === qs;
}

/**
 * THE WAY BACK TO THE LIST (OSO-1230, Camilla): whether this group was opened
 * from Udforsk grupper, so its card can offer "‹ Udforsk grupper". Remembered
 * while the reader stays in the group (its tabs, its posts, a step back from
 * one) and forgotten when they arrive at it from anywhere else. One answer
 * per group, so a visit to another group and a step back keeps this one's.
 * Asked once, as the card mounts, about `path`, the page shown. A reload
 * starts empty, so a group opened by a link answers no, as `routeBefore` does.
 *
 * Re-entering the group through a page without its card (a post, an admin
 * page) neither asks nor forgets, so an old yes can outlive the trip. Harmless:
 * the link then opens the list at its remembered address.
 */
const openedFromList = new Set<string>();
export function cameFromList(slug: string, path: string): boolean {
  const group = `/grupper/${slug}`;
  // A card drawn while the group is still on its way (`NavigationPending`)
  // stands under the list's address, which is not yet the page behind.
  const shown = path === group || path.startsWith(`${group}/`) ? path : group;
  const before = routeBefore(shown);
  if (before === "/grupper") openedFromList.add(slug);
  else if (before !== null && before !== group && !before.startsWith(`${group}/`)) openedFromList.delete(slug);
  return openedFromList.has(slug);
}

/** The list as the reader left it: its search, view and order. */
export function listHref(): string {
  return `/grupper${lastWritten ?? ""}`;
}

/** Test seam. */
export function __resetGrupperUrl(): void {
  lastWritten = null;
  openedFromList.clear();
}

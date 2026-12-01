import type { components } from "@theta/api-client";

import type { Call } from "../post/api";
import { publicParam } from "./publicOnly";

type S = components["schemas"];
export type Group = S["Group"];
/** `favourite` ("Mest aktive") is gone (OSO-1430); the server still serves it, as Anbefalet, to older builds. */
export type GroupSort = "recommended" | "largest" | "newest";
/** Kun offentlige (OSO-1430): only the literal `"true"`, and left out when off. */
type PublicOnly = { public?: "true" };
/** The directory's orders: Nærmest is its own list (`GET /groups/near`), never sent to `GET /groups`. */
export type DirectorySort = GroupSort | "nearest";
export type NearbyGroups = S["NearbyGroups"];
export type Point = S["Point"];
export type GroupCount = S["GroupCount"];

/** The group lists — Mine grupper and the directory — spread into `createApi` (src/dm/api.ts). */
export function groupListCalls(call: Call) {
  return {
    /**
     * `GET /groups`: `member: "me"` is Mine grupper, `"invited"` the groups with
     * an open invitation (OSO-1511), `"following"` the public groups you follow
     * (OSO-1524); `q`/`sort`/`location` the directory. Cursor-paged.
     */
    groups: (q: { member?: "me" | "invited" | "following"; q?: string; sort?: GroupSort | "personal"; location?: string; cursor?: string; limit?: number } & PublicOnly) =>
      call<Group[]>({ method: "GET", path: "/groups", query: { limit: 30, ...q } }),
    /** `GET /groups/near`: the groups near a point, or (no point) near the viewer's profile area. */
    nearGroups: (publicOnly = false) =>
      call<NearbyGroups>({ method: "GET", path: "/groups/near", query: publicParam(publicOnly) }),
    /** `GET /group-locations`: the groups per place, `location: null` the ones with none — the web map's facet. */
    groupCount: (q: { q?: string } & PublicOnly) => call<GroupCount>({ method: "GET", path: "/group-count", query: q }),
    /** Your own order for your groups (the web's side menu's): every id, top first. */
    setGroupOrder: (groupIds: number[]) => call<null>({ method: "PUT", path: "/me/group-order", body: { groupIds } }),
  };
}

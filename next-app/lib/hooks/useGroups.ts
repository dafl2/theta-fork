"use client";

import { useEffect, useRef } from "react";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
  type QueryClient,
  keepPreviousData,
} from "@tanstack/react-query";
import {
  paginate,
  type components,
  type Group,
  type MoveTarget,
  type Page,
  type paths,
} from "@theta/api-client";
import { thetaApi, dataOf, pageOf } from "@/lib/api/theta";
import { groupDocumentKey, groupPostsKey, invalidateGroupDocuments } from "@/lib/hooks/useGroupPage";
import { retryUnlessRefused } from "./queryRetry";
import { conversationsKey } from "./useConversations";

/**
 * THE GROUPS COLLECTION, ON /api/v1 — spec §2.14
 *
 * `lib/api/groups.ts` is GONE and this is what replaced it. What that module
 * did that nothing here does any more:
 *
 *  - `getGroupBySlug` + `getGroup`. TWO reads of one thing, because a slug was
 *    not an address. `{ref}` is either (D8), so `useV1Group` in
 *    `useGroupPage.ts` is the only group read there is and every screen that
 *    used to resolve a slug to an id now just passes the slug down.
 *  - `getGroups` / `getMyGroups` / `getSubGroups` / `getGroupLocations`. FOUR
 *    routes; `?sort=`, `?member=me`, `?parent=` and `?hasLocation=` on one
 *    collection. `useV1Groups` is all four.
 *  - `setGroupActivityPub` and the separate moderation-settings PUT: three
 *    legacy verbs merged into one PATCH, so `useUpdateGroup` is one mutation.
 *  - `toggleFavouriteGroup`, a PUT with no body whose answer depended on what
 *    the row happened to be. Two tabs toggling twice left it in whichever
 *    state the race decided; `PATCH …/membership {isFavourite}` states the
 *    value it wants.
 *
 * `?page=` is gone with them. Every listing here is cursor-paged (§1.3) and
 * NOTHING carries a `total` — a screen that wants to say "N grupper" needs a
 * facet or a different sentence, not a second request (D4).
 */

type Schemas = components["schemas"];

/** One row of the map's facet: a place, and how many groups are at it. */
export type GroupLocation = Schemas["GroupLocation"];
export type GroupCount = Schemas["GroupCount"];
export type GroupMapPoint = Schemas["GroupMapPoint"];
export type GroupPoint = Schemas["GroupPoint"];
export type GroupStats = Schemas["GroupStats"];
export type GroupAttachment = Schemas["GroupAttachment"];
/** Named from the document, so a sort the server drops stops compiling here. */
export type GroupListSort = NonNullable<
  NonNullable<paths["/groups"]["get"]["parameters"]["query"]>["sort"]
>;

/**
 * A 404 IS A REAL ANSWER (D7) and every read in this domain can give one: a
 * Skjult group by its legacy slug, a group that does not exist, an admin-only read reached by a
 * member — all three are the same bytes, deliberately. Retrying it is retrying
 * a correct response, so no read here does.
 */
interface GroupListFilters {
  q?: string | undefined;
  sort?: GroupListSort | undefined;
  /** A group id or slug, or `"none"` for top-level groups only. */
  parent?: string | number | undefined;
  /** Only the groups the viewer is an ACTIVE member of. */
  memberOnly?: boolean | undefined;
  /** `kommune:0101` — the drill-down half of the map's facet. */
  location?: string | undefined;
  /** `false`: only the groups without a pin, the list behind a numbered place (OSO-1344). */
  hasPoint?: boolean | undefined;
  /** Kun offentlige (OSO-1430): only the groups with public privacy. */
  publicOnly?: boolean | undefined;
  limit?: number | undefined;
}

/**
 * The key carries EVERY filter, and `limit` with them.
 *
 * Not tidiness: §1.3 folds the filter set into the cursor, so a cursor minted
 * under one set is a `400 cursorMismatch` under another — and two screens
 * sharing a key while asking for different pages is how a cache serves one of
 * them the other's rows.
 */
function groupsKey(filters: GroupListFilters): (string | number | boolean)[] {
  return [
    "v1",
    "groups",
    filters.q ?? "",
    filters.sort ?? "",
    filters.parent === undefined ? "" : String(filters.parent),
    filters.memberOnly ?? false,
    filters.location ?? "",
    filters.hasPoint ?? "",
    filters.publicOnly ?? false,
    filters.limit ?? 0,
  ];
}

/**
 * One page of the groups collection.
 *
 * `hasMore`/`nextCursor` and nothing else: the old `meta.page` counter is the
 * exact bug D4 names — a list that silently stops at page one because the
 * caller read an offset that is no longer there.
 */
export function useV1Groups(filters: GroupListFilters = {}, options: { enabled?: boolean } = {}) {
  return useInfiniteQuery({
    queryKey: groupsKey(filters),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      thetaApi.http
        .GET("/groups", {
          params: {
            query: {
              ...(filters.q ? { q: filters.q } : {}),
              ...(filters.sort ? { sort: filters.sort } : {}),
              ...(filters.parent !== undefined ? { parent: String(filters.parent) } : {}),
              ...(filters.memberOnly ? { member: "me" as const } : {}),
              ...(filters.location ? { location: filters.location } : {}),
              ...(filters.hasPoint !== undefined ? { hasPoint: String(filters.hasPoint) as "true" | "false" } : {}),
              ...(filters.publicOnly ? { public: "true" as const } : {}),
              ...(filters.limit ? { limit: filters.limit } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
        .then(pageOf<Group>),
    getNextPageParam: (last: Page<Group>) => (last.hasMore ? last.nextCursor : undefined),
    enabled: options.enabled ?? true,
    retry: retryUnlessRefused,
    staleTime: 60 * 1000,
  });
}

/** The flat list, for the many screens that render one grid and one "load more". */
export function flatGroups(pages: { pages: Page<Group>[] } | undefined): Group[] {
  return pages?.pages.flatMap((page) => page.items) ?? [];
}

/**
 * THE MAP'S SOURCE, AND IT IS NOT A LIST OF GROUPS ANY MORE.
 *
 * `GET /theta/groups/locations` shipped every located group — 30,000 rows on
 * one response — so the client could count them per place. `GET
 * /group-locations` is the AGGREGATE: one row per distinct `baseLocation`,
 * plus the `location: null` row that carries the "uden placering" figure the
 * old `meta.without_location` did. Drilling into a marker is
 * `GET /groups?location=<token>`, which runs the same predicate, so a facet
 * count and the list behind it cannot disagree.
 *
 * There is NO `meta.scope` on this route and the description says why: nothing
 * here counts a group the caller may not know exists.
 *
 * All pages are walked in the query function rather than by a component,
 * because a map with two thirds of its markers is not a partially-loaded map,
 * it is a wrong one. The facet is one row per PLACE, so this is bounded by the
 * Danish location dataset and not by the number of groups.
 */
export function useV1GroupLocations(parent?: string | number, q?: string, publicOnly = false) {
  return useQuery({
    queryKey: ["v1", "group-locations", parent === undefined ? "" : String(parent), q ?? "", publicOnly],
    queryFn: async () => {
      const rows: GroupLocation[] = [];
      for await (const row of paginate<GroupLocation>((cursor) =>
        thetaApi.http
          .GET("/group-locations", {
            params: {
              query: {
                ...(parent !== undefined ? { parent: String(parent) } : {}),
                ...(q ? { q } : {}),
                ...(publicOnly ? { public: "true" as const } : {}),
                // Pinned groups are their own markers (`useV1GroupPoints`).
                hasPoint: "false" as const,
                ...(cursor ? { cursor } : {}),
                limit: 100,
              },
            },
          })
          .then(pageOf<GroupLocation>),
      )) {
        rows.push(row);
      }
      return rows;
    },
    retry: retryUnlessRefused,
    staleTime: 5 * 60 * 1000,
    // While a new search is read, the map keeps the last one's points rather
    // than going blank on every keystroke.
    placeholderData: keepPreviousData,
  });
}

/** The pinned groups, one marker each (`GET /group-points`), paged like the facet. */
export function useV1GroupPoints(parent?: string | number, q?: string, publicOnly = false) {
  return useQuery({
    queryKey: ["v1", "group-points", parent === undefined ? "" : String(parent), q ?? "", publicOnly],
    queryFn: async () => {
      const rows: GroupPoint[] = [];
      for await (const row of paginate<GroupPoint>((cursor) =>
        thetaApi.http
          .GET("/group-points", {
            params: {
              query: {
                ...(parent !== undefined ? { parent: String(parent) } : {}),
                ...(q ? { q } : {}),
                ...(publicOnly ? { public: "true" as const } : {}),
                ...(cursor ? { cursor } : {}),
                limit: 100,
              },
            },
          })
          .then(pageOf<GroupPoint>),
      )) {
        rows.push(row);
      }
      return rows;
    },
    retry: retryUnlessRefused,
    staleTime: 5 * 60 * 1000,
    placeholderData: keepPreviousData,
  });
}

/**
 * HOW MANY GROUPS A SEARCH FINDS, and how many of them have no place
 * (`GET /group-count`): the count beside Udforsk grupper's switch and above an
 * admin's subgroup map. One request — not the map's whole facet walked and
 * summed. The last search's number stays while the next is counted.
 */
export function useV1GroupCount(
  parent?: string | number,
  q?: string,
  { enabled = true, publicOnly = false }: { enabled?: boolean; publicOnly?: boolean } = {},
) {
  return useQuery({
    enabled,
    queryKey: ["v1", "group-count", parent === undefined ? "" : String(parent), q ?? "", publicOnly],
    queryFn: () =>
      thetaApi.http
        .GET("/group-count", {
          params: {
            query: {
              ...(parent !== undefined ? { parent: String(parent) } : {}),
              ...(q ? { q } : {}),
              ...(publicOnly ? { public: "true" as const } : {}),
            },
          },
        })
        .then(dataOf<GroupCount>),
    retry: retryUnlessRefused,
    staleTime: 60 * 1000,
    placeholderData: keepPreviousData,
  });
}

/**
 * A group's statistics. ADMINS ONLY, and a non-admin gets a 404 rather than a
 * 403 — the same answer a group that does not exist gives (D7). The screen
 * renders that as "not found", never as an error, or the refusal becomes the
 * disclosure the port closed.
 */
export function useV1GroupStats(ref: string) {
  return useQuery({
    queryKey: ["v1", "group-stats", ref],
    queryFn: () =>
      thetaApi.http
        .GET("/groups/{ref}/stats", { params: { path: { ref } } })
        .then(dataOf<GroupStats>),
    enabled: ref.length > 0,
    retry: retryUnlessRefused,
    staleTime: 60 * 1000,
  });
}

/**
 * The gallery, as ATTACHMENTS rather than as posts-with-images.
 *
 * Each row carries real `renditions`, so the grid stops downloading full-size
 * originals to draw thumbnails — which is what `getGroupMedia` did.
 */
export function useV1GroupAttachments(ref: string, kind?: "image" | "video") {
  return useInfiniteQuery({
    queryKey: ["v1", "group-attachments", ref, kind ?? ""],
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) =>
      thetaApi.http
        .GET("/groups/{ref}/attachments", {
          params: {
            path: { ref },
            query: {
              ...(kind ? { kind } : {}),
              ...(pageParam ? { cursor: pageParam } : {}),
            },
          },
        })
        .then(pageOf<GroupAttachment>),
    getNextPageParam: (last: Page<GroupAttachment>) =>
      last.hasMore ? last.nextCursor : undefined,
    enabled: ref.length > 0,
    retry: retryUnlessRefused,
  });
}

/* -------------------------------------------------------------- mutations */

/**
 * Everything that changes a group, invalidated in one place.
 *
 * `["v1","group",ref]` is keyed by whatever the caller addressed the group by,
 * so both the slug and the id form have to be dropped rather than guessed at —
 * which is what `invalidateGroupDocuments` now does for every caller, this one
 * included. The `group` argument stays because it says at the CALL SITE that a
 * group document was touched and not only the list.
 */
function invalidateGroup(queryClient: QueryClient, group?: Pick<Group, "id" | "slug">) {
  void queryClient.invalidateQueries({ queryKey: ["v1", "groups"] });
  void queryClient.invalidateQueries({ queryKey: ["v1", "group-locations"] });
  // A pin moved or removed: the map's pins and the "Nærmest" list (`useNearGroups`) follow it.
  void queryClient.invalidateQueries({ queryKey: ["v1", "group-points"] });
  void queryClient.invalidateQueries({ queryKey: ["v1", "groups-near"] });
  if (group) invalidateGroupDocuments(queryClient);
}

/**
 * Every member list and request list, under every ref spelling and every
 * group below: an audience flip or a move removes members from the group and
 * from the members-only sub-groups under it, and a list cached before that
 * would still show them.
 */
function invalidateMemberLists(queryClient: QueryClient) {
  void queryClient.invalidateQueries({ queryKey: ["v1", "members"] });
}

export function useCreateGroup() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["CreateGroupBodyInput"]) =>
      thetaApi.http.POST("/groups", { body }).then(dataOf<Group>),
    onSuccess: (group, body) => {
      invalidateGroup(queryClient, group);
      // A group made with its chat has a new conversation in the inbox.
      if (body.chat) void queryClient.invalidateQueries({ queryKey: conversationsKey });
    },
  });
}

/** Every save of one group's settings, for a page that shows the ones still out (`useMutationState`). */
export const groupUpdateKey = (ref: string) => ["v1", "group-update", ref] as const;

/**
 * Group settings, hidden tabs and the emoji policy — three legacy PUTs, one
 * PATCH (§1.7): an absent key is untouched, an explicit `null` clears, and a
 * server-owned field is `400 readOnlyField` BY NAME rather than silently
 * ignored.
 *
 * OSO-1420: the answer is the whole group, written into its document at once
 * (as `useMoveGroup` does), so a control that shows `variables` while the
 * PATCH is out does not fall back to the old value until the re-read lands.
 * The writes to one group go out one at a time (`scope`): two quick switches
 * on Faner each send the whole `hiddenTabs`, and the later must land last.
 */
export function useUpdateGroup(ref: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: groupUpdateKey(ref),
    mutationFn: (body: Schemas["UpdateGroupBodyInput"]) =>
      thetaApi.http
        .PATCH("/groups/{ref}", { params: { path: { ref } }, body })
        .then(dataOf<Group>),
    scope: { id: `group-update-${ref}` },
    onSuccess: (group, body) => {
      queryClient.setQueryData(groupDocumentKey(ref), group);
      invalidateGroup(queryClient, group);
      // D5: narrowing the audience removed the members it no longer admits.
      if (body.audience !== undefined) invalidateMemberLists(queryClient);
    },
  });
}

/**
 * The caller leaves the group's pages on success (OSO-1046). The group's own
 * entries go when this hook unmounts, not before: removed while the group's
 * layout is still mounted, it would read the group again and flash "not
 * found". The app's `DeleteGroupScreen` does the same.
 */
export function useDeleteGroup(ref: string) {
  const queryClient = useQueryClient();
  const forget = useRef<(() => void) | null>(null);
  useEffect(() => () => forget.current?.(), []);
  return useMutation({
    mutationFn: () =>
      thetaApi.http
        .DELETE("/groups/{ref}", { params: { path: { ref } } })
        .then(dataOf<null>),
    onSuccess: () => {
      invalidateGroup(queryClient);
      const id = queryClient.getQueryData<Group>(groupDocumentKey(ref))?.id;
      forget.current = () => {
        for (const key of [groupDocumentKey(ref), groupDocumentKey(id ?? ref), groupPostsKey(ref)]) {
          queryClient.removeQueries({ queryKey: key });
        }
      };
    },
  });
}

/* ---------------------------------------------------- the group tree (OSO-1452) */

export type AudiencePreview = Schemas["AudiencePreview"];
export type MovePreview = Schemas["MovePreview"];
type PrivacyLevel = Group["privacyLevel"];

export const audiencePreviewKey = (ref: string) => ["v1", "group-audience-preview", ref] as const;

/**
 * D5: who switching a sub-group to members-only would remove, a dry run
 * (`GET …/audience-preview`). Asked at the moment the admin picks "Kun
 * medlemmer af …", from the click, never kept: the answer is about now, so
 * `staleTime: 0`.
 */
export function useAudiencePreviewFetcher(ref: string): () => Promise<AudiencePreview> {
  const queryClient = useQueryClient();
  return () =>
    queryClient.fetchQuery({
      queryKey: audiencePreviewKey(ref),
      queryFn: () =>
        thetaApi.http
          .GET("/groups/{ref}/audience-preview", { params: { path: { ref }, query: { audience: "members_only" } } })
          .then(dataOf<AudiencePreview>),
      staleTime: 0,
      retry: retryUnlessRefused,
    });
}

/**
 * The groups this group may be moved under (D13), `GET …/move-targets`,
 * pickable first, each with why it cannot be picked when it cannot
 * (`unavailableReason`, OSO-1572). `q` narrows it; platform staff who administer neither side must send
 * one (`scopeRequired`), so the caller leaves `enabled` off until they do.
 */
export function useMoveTargets(ref: string, q: string, options: { enabled: boolean }) {
  return useQuery({
    queryKey: ["v1", "group-move-targets", ref, q],
    queryFn: () =>
      thetaApi.http
        .GET("/groups/{ref}/move-targets", { params: { path: { ref }, query: q ? { q } : {} } })
        .then(dataOf<MoveTarget[]>),
    enabled: options.enabled,
    placeholderData: keepPreviousData,
    retry: retryUnlessRefused,
    staleTime: 30 * 1000,
  });
}

/**
 * What a move would do (D13), `GET …/move-preview`, a dry run: what the group
 * becomes and how many memberships go. Read while the dialog is open, so the
 * admin sees it before confirming (D15). `parentGroupId: null` is a detach.
 */
export function useMovePreview(
  ref: string,
  move: { parentGroupId: Group["id"] | null; privacyLevel: PrivacyLevel | null } | null,
) {
  return useQuery({
    queryKey: ["v1", "group-move-preview", ref, move?.parentGroupId ?? "", move?.privacyLevel ?? ""],
    queryFn: () =>
      thetaApi.http
        .GET("/groups/{ref}/move-preview", {
          params: {
            path: { ref },
            query: {
              ...(move!.parentGroupId != null ? { parentGroupId: move!.parentGroupId } : {}),
              ...(move!.privacyLevel ? { privacyLevel: move!.privacyLevel } : {}),
            },
          },
        })
        .then(dataOf<MovePreview>),
    enabled: move !== null,
    retry: retryUnlessRefused,
    staleTime: 0,
  });
}

/**
 * D13: detach (`parentGroupId: null`, with the privacy the dialog asked for)
 * or attach. The answer is the group as the actor now sees it, written into
 * its document at once (the settings page says where it now sits without
 * waiting for a re-read); every group list and the group documents are
 * re-read too, since the tree changed under them.
 */
export function useMoveGroup(ref: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["MoveGroupBodyInput"]) =>
      thetaApi.http
        .POST("/groups/{ref}/move", { params: { path: { ref } }, body })
        .then(dataOf<Group>),
    onSuccess: (group) => {
      queryClient.setQueryData(groupDocumentKey(ref), group);
      invalidateGroup(queryClient, group);
      // An attach can remove members the new parent does not admit (`removedCount`).
      invalidateMemberLists(queryClient);
    },
  });
}

/**
 * D14: every group below `ref`, at any depth, in tree order (parent before
 * its children), `GET /groups?ancestor=`. One page by contract: the server
 * ignores cursors here and caps the tree at 500 rows.
 */
export function useGroupSubtree(ref: string, options: { enabled: boolean }) {
  return useQuery({
    queryKey: ["v1", "groups", "subtree", ref],
    queryFn: () =>
      thetaApi.http
        .GET("/groups", { params: { query: { ancestor: ref } } })
        .then(pageOf<Group>)
        .then((page) => page.items),
    enabled: options.enabled,
    retry: retryUnlessRefused,
    staleTime: 60 * 1000,
  });
}

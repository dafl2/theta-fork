import type { components } from "@theta/api-client";

import { seg, type Call } from "../../post/api";
import type { Group, GroupRule } from "../../post/types";

type S = components["schemas"];
export type UpdateGroup = S["UpdateGroupBodyInput"];

/**
 * The group admin's settings calls (Gruppeindstillinger, Faner, Grupperegler,
 * Undergrupper), spread into `createApi` (src/dm/api.ts). The rules' read is
 * `postCalls`' `groupRules`, the PATCH `groupCalls`' `updateGroup`, the
 * sub-group list `groupCalls`' `subGroups`; the cover's upload is `uploadFile`.
 */
export function adminSettingsCalls(call: Call) {
  return {
    /** 422 with the reason when it has sub-groups. */
    deleteGroup: (ref: string) => call<null>({ method: "DELETE", path: `/groups/${seg(ref)}` }),

    createRule: (ref: string, body: { title: string; body: string | null }) =>
      call<GroupRule>({ method: "POST", path: `/groups/${seg(ref)}/rules`, body }),
    /** `position` moves the rule and renumbers the rest server-side. */
    updateRule: (ref: string, id: number, body: { title?: string; body?: string | null; position?: number }) =>
      call<GroupRule>({ method: "PATCH", path: `/groups/${seg(ref)}/rules/${id}`, body }),
    deleteRule: (ref: string, id: number) => call<null>({ method: "DELETE", path: `/groups/${seg(ref)}/rules/${id}` }),

    createGroup: (body: S["CreateGroupBodyInput"]) => call<Group>({ method: "POST", path: "/groups", body }),

    // The group tree (OSO-1452 D5, OSO-1361 D13): dry runs first, then the write.
    /** Who `open` -> `members_only` removes; `?audience=open` is always empty. 404 unless an admin. */
    audiencePreview: (ref: string) =>
      call<S["AudiencePreview"]>({ method: "GET", path: `/groups/${seg(ref)}/audience-preview`, query: { audience: "members_only" } }),
    /** Groups this one may move under (at most 50, pickable first), each with its `ancestors` for the path and `unavailableReason` (OSO-1572). */
    moveTargets: (ref: string, q?: string) => call<S["MoveTarget"][]>({ method: "GET", path: `/groups/${seg(ref)}/move-targets`, query: { q } }),
    /** What the move would do: no `parentGroupId` = detach. Answers the move's own 403/422. */
    movePreview: (ref: string, q: { parentGroupId: number | null; privacyLevel?: Group["privacyLevel"] }) =>
      call<S["MovePreview"]>({ method: "GET", path: `/groups/${seg(ref)}/move-preview`, query: { parentGroupId: q.parentGroupId ?? undefined, privacyLevel: q.privacyLevel } }),
    /** `parentGroupId: null` detaches (then `privacyLevel` is required). Answers the group as the actor now sees it. */
    moveGroup: (ref: string, body: S["MoveGroupBodyInput"]) => call<Group>({ method: "POST", path: `/groups/${seg(ref)}/move`, body }),
  };
}

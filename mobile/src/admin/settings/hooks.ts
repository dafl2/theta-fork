import { useQueryClient, type Query, type QueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { useApi } from "../../dm/hooks";
import { groupKey } from "../../group/hooks";
import type { Group } from "../../post/types";
import type { UpdateGroup } from "./api";

/** A group's sub-groups (the admin's Undergrupper list), under the group's own key. */
export const subGroupsKey = (slug: string) => [...groupKey(slug), "subgroups"];

/** What the group lists (lane P's `["groups", …]`) draw from a group: a change to one of these re-reads them. */
const LISTED: (keyof UpdateGroup)[] = ["name", "description", "coverImageUploadId", "privacyLevel", "baseLocation", "point", "audience"];

/** A cached group document (`["group", ref]`) whose group `match`es. */
export const isDocOf = (match: (g: Group) => boolean) => (q: Query) => q.queryKey[0] === "group" && q.queryKey.length === 2 && !!q.state.data && match(q.state.data as Group);

/**
 * Into every cached spelling of this group's document (the slug, an id, an old
 * slug a link came in by): each screen reads the one its route named.
 */
function writeGroup(qc: QueryClient, group: Group) {
  for (const q of qc.getQueryCache().findAll({ predicate: isDocOf((g) => g.id === group.id) })) {
    qc.setQueryData(q.queryKey, group);
  }
  qc.setQueryData(groupKey(group.slug), group);
}

/**
 * One save queue per group, whichever screen saves: module state, not a
 * hook's (Faner's switches, the questions' list and a question's screen all
 * write the same document). `confirmed` is the last group the server answered.
 */
const saves = new Map<string, { tail: Promise<unknown>; seq: number; pending: number; failed: boolean; confirmed?: Group }>();

/**
 * `PATCH /groups/{ref}`, shown at once (§0.3) — the settings lane's queue
 * (src/settings/hooks.ts useUpdatePrefs) for the group document. The change
 * goes into the group cache before it is sent; the PATCHes are SERIALISED, so
 * they land in the order they were made, and only the newest answer replaces
 * the cache. A whole-array field (`hiddenTabs`, `applicationQuestions`) is
 * given as a function of the group: applied to the cache for the screen, and
 * again, when its turn comes, to the last CONFIRMED group for the body — so a
 * change that failed before it is not sent again inside a later one. If any
 * failed, the cache goes back to the last group the server confirmed once the
 * queue has drained, and the failed call rejects: a `SwitchRow`
 * snaps back and toasts, other callers say so themselves. Every screen of the
 * group (the header too) reads that cache, so they all follow. `slug` is the
 * group's CANONICAL slug (`useAdminGroup`'s `ref`): one queue per group.
 */
export function useUpdateGroup(slug: string) {
  const api = useApi();
  const qc = useQueryClient();
  return useCallback(
    (change: UpdateGroup | ((current: Group) => UpdateGroup)): Promise<Group> => {
      const q = saves.get(slug) ?? { tail: Promise.resolve(), seq: 0, pending: 0, failed: false };
      saves.set(slug, q);
      // Under whichever spelling the screens' routes cached it (an id, an old slug).
      const current = qc
        .getQueryCache()
        .findAll({ predicate: isDocOf((g) => g.slug === slug) })
        .sort((a, b) => b.state.dataUpdatedAt - a.state.dataUpdatedAt)[0]?.state.data as Group | undefined;
      if (q.pending++ === 0) {
        q.failed = false;
        q.confirmed = current;
      }
      const patchOf = (g: Group) => (typeof change === "function" ? change(g) : change);
      if (current) writeGroup(qc, { ...current, ...(patchOf(current) as Partial<Group>) });
      const n = ++q.seq;
      const run = q.tail.then(async () => {
        const patch = patchOf((q.confirmed ?? current)!);
        try {
          const group = (await api.updateGroup(slug, patch)).data;
          q.confirmed = group;
          if (n === q.seq) writeGroup(qc, group);
          if (LISTED.some((k) => k in patch)) void qc.invalidateQueries({ queryKey: ["groups"] });
          return group;
        } catch (e) {
          q.failed = true;
          throw e;
        } finally {
          if (--q.pending === 0 && q.failed && q.confirmed) writeGroup(qc, q.confirmed);
        }
      });
      q.tail = run.catch(() => {});
      return run;
    },
    [api, qc, slug],
  );
}

"use client";

import { useState } from "react";
import type { components } from "@theta/api-client";
import { useMutationState } from "@tanstack/react-query";
import { groupUpdateKey, useUpdateGroup } from "@/lib/hooks/useGroups";

type UpdateGroupInput = components["schemas"]["UpdateGroupBodyInput"];

/** When the newest of these saves was sent; 0 for none. */
const latestSent = (saves: { at: number }[]) => Math.max(0, ...saves.map((s) => s.at));

/**
 * AN ADMIN PAGE'S SWITCHES, SAVED AS THEY ARE FLIPPED (OSO-1420): Faner and
 * Gruppechat (OSO-1634).
 *
 * A change shows the moment it is made, and nothing dims while it saves;
 * each PATCH's answer then replaces it (`useUpdateGroup`). `pending` is every
 * save still out laid over each other in the order sent, so a switch flipped
 * while another change is on its way sends a body that already holds the
 * earlier ones: read a field as `pending.x ?? group.x`.
 *
 * `failed` is said for the run of changes it belongs to: one made once
 * everything had settled starts a new run, after the last save sent before
 * it. The first run starts at arrival: a save that failed before, here or
 * on another page, is not this page's to report. And only for a save of
 * `fields`, this page's own: the same queue carries Indstillinger's,
 * Moderering's and the group header's.
 */
export function useSettingSaves(slug: string, fields: readonly (keyof UpdateGroupInput)[]) {
  const mutation = useUpdateGroup(slug);
  const saves = useMutationState({
    filters: { mutationKey: groupUpdateKey(slug) },
    select: (save) => ({
      status: save.state.status,
      variables: save.state.variables as UpdateGroupInput,
      at: save.state.submittedAt,
    }),
  });
  const [runAfter, setRunAfter] = useState(() => latestSent(saves));

  const pendingSaves = saves.filter((save) => save.status === "pending");
  const pending: UpdateGroupInput = Object.assign({}, ...pendingSaves.map((save) => save.variables));
  const failed = saves.some(
    (save) => save.status === "error" && save.at > runAfter && fields.some((field) => field in (save.variables ?? {})),
  );
  const save = (body: UpdateGroupInput) => {
    if (pendingSaves.length === 0) setRunAfter(latestSent(saves));
    mutation.mutate(body);
  };
  return { pending, failed, save };
}

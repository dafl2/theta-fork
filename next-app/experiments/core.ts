"use client";

import { useMutation, useQueryClient } from "@tanstack/react-query";
import type { components } from "@theta/api-client";
import { dataOf, thetaApi } from "@/lib/api/theta";
import { meKey, useMe } from "@/lib/hooks/useCurrentUser";

/**
 * OPT-IN EXPERIMENTS, SWITCHED ON UNDER /indstillinger/eksperimentelt.
 *
 * TWO HALVES, AND AN EXPERIMENT IS ACTIVE ONLY WITH BOTH (OSO-856).
 *
 * The GRANT: a site admin gives an experiment to named people (`/admin`), and
 * `me.experiments` lists the ones this person has. It is the operator's
 * decision about who may try something, and revoking it must reach every
 * device the person uses.
 *
 * The OPT-IN: the person switches a granted experiment on themselves
 * (`PUT /me/experiments/{feature}`), and `me.enabledExperiments` lists what is
 * both granted and switched on. It is server-side (OSO-1077) so that opting in
 * once, on the web or in the app, turns it on on every device; it used to be
 * per browser, in `localStorage`, and those keys no longer decide anything
 * (channel mode keeps its own as a copy for its boot script, `channels/mode.ts`).
 */
export type Experiment = components["schemas"]["UserFeature"];

/**
 * `active` is what a feature checks. While `/me` is still loading it is false,
 * so nothing an experiment fetches goes out before we know the person may have
 * it, and a revoked grant (which also clears the opt-in) turns it off.
 */
export function useExperiment(name: Experiment): { granted: boolean; active: boolean } {
  const { data: me } = useMe();
  // `?.` on both lists: a `/me` from an older backend lacks the field, and a
  // missing field must read as "nothing".
  return {
    granted: me?.experiments?.includes(name) ?? false,
    active: me?.enabledExperiments?.includes(name) ?? false,
  };
}

/** The settings card's switch: writes the opt-in, then reads `/me` again. */
export function useSetExperiment(name: Experiment) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (enabled: boolean) =>
      dataOf<null>(
        await thetaApi.http.PUT("/me/experiments/{feature}", {
          params: { path: { feature: name } },
          body: { enabled },
        }),
      ),
    onSettled: () => queryClient.invalidateQueries({ queryKey: meKey }),
  });
}

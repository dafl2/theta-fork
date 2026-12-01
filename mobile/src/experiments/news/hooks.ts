import { useIsMutating, useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { NewsPrefs } from "@theta/api-client";
import { useCallback } from "react";

import { lookupLocation } from "../../../../next-app/lib/locations";
import { useApi } from "../../dm/hooks";
import { useT } from "../../i18n";
import news from "../../i18n/messages/news";
import ui from "../../i18n/messages/ui";
import { useToast } from "../../ui/Toast";

const PREFS_KEY = ["news", "prefs"] as const;
const SAVE_KEY = ["news", "prefs", "save"] as const;

/**
 * The last document the server sent (a read, or a save's answer): what a
 * failed save goes back to, since the cache holds what was not saved. Module
 * state, as the save queue is one for the app; a new member's first read
 * replaces it before they can change anything.
 */
let confirmed: NewsPrefs | undefined;

export function useNewsPrefs() {
  const api = useApi();
  return useQuery({ queryKey: PREFS_KEY, queryFn: async () => (confirmed = (await api.newsPrefs()).data) });
}

/** Whether a save is on its way (a pull then leaves the prefs to it). */
export function useSavingNewsPrefs(): () => boolean {
  const qc = useQueryClient();
  return useCallback(() => qc.isMutating({ mutationKey: SAVE_KEY }) > 0, [qc]);
}

/** The same, as state: the tab waits for a save's chips before calling a chip empty. */
export function useNewsPrefsSaving(): boolean {
  return useIsMutating({ mutationKey: SAVE_KEY }) > 0;
}

/** The outlets, for a card's name and kind and the settings' switches; the list lives in the server's code. */
export function useNewsSources() {
  const api = useApi();
  return useQuery({ queryKey: ["news", "sources"], queryFn: async () => (await api.newsSources()).data ?? [], staleTime: 60 * 60_000 });
}

/**
 * The reader's kommuner and muted outlets, saved the moment they change (the
 * settings' rule, spec 2026-09-25 §0.3): into the cache at once, then PUT.
 * The body is the WHOLE lists, so the writes run one at a time (a mutation
 * scope) and each sends the cache as it is when its turn comes, every change
 * made before it included. The last to land brings the chips. A failure says
 * so and puts back the server's last document (every change not yet saved
 * goes with it, offline too), then reads it again; a switch snaps back.
 */
export function useSaveNewsPrefs(): (change: (p: NewsPrefs) => Partial<NewsPrefs>) => Promise<void> {
  const api = useApi();
  const qc = useQueryClient();
  const toast = useToast();
  const tu = useT(ui);
  const { mutate } = useMutation({
    mutationKey: SAVE_KEY,
    scope: { id: "news-prefs" },
    mutationFn: async () => {
      const p = qc.getQueryData<NewsPrefs>(PREFS_KEY)!;
      return (await api.updateNewsPrefs({ kommuner: p.kommuner, mutedSourceIds: p.mutedSourceIds })).data;
    },
    // Still counted as pending here, so 1 is this one: the last.
    onSuccess: (saved) => {
      confirmed = saved;
      if (qc.isMutating({ mutationKey: SAVE_KEY }) === 1) qc.setQueryData(PREFS_KEY, saved);
    },
    onError: () => {
      toast(tu.changeNotSaved);
      if (confirmed) qc.setQueryData(PREFS_KEY, confirmed);
      void qc.invalidateQueries({ queryKey: PREFS_KEY, exact: true });
    },
  });
  return useCallback(
    async (change) => {
      // A read already on its way (the settings' own mount, a pull) would land over the change: dropped first.
      await qc.cancelQueries({ queryKey: PREFS_KEY, exact: true });
      const p = qc.getQueryData<NewsPrefs>(PREFS_KEY);
      if (!p) return;
      qc.setQueryData<NewsPrefs>(PREFS_KEY, { ...p, ...change(p) });
      mutate();
    },
    [qc, mutate],
  );
}

/** A kommune token's name ("Silkeborg"); `land:gl` is not in the place list. */
export function useKommuneName(): (token: string) => string {
  const tm = useT(news);
  return useCallback((token: string) => (token === "land:gl" ? tm.greenland : (lookupLocation(token)?.navn ?? token)), [tm]);
}

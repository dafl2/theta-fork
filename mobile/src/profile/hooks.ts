import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCallback } from "react";

import { useAuthMaybe } from "../auth/AuthProvider";
import { useApi } from "../dm/hooks";
import { ApiError } from "../dm/transport";
import type { Group } from "../groups/api";
import type { MyInviteLink, UpdateMe } from "./api";

export const profileKey = (id: number) => ["user", id] as const;
export const myInviteLinksKey = ["me", "invite-links"] as const;

/**
 * A profile. Not retried on an ANSWER — a 404 (no such person, D7), a 401, a
 * 429 (retrying spends a budget that is already gone) — only on a transport
 * failure, as the web's `retryUnlessRefused`.
 */
export function useProfile(id: number) {
  const api = useApi();
  return useQuery({
    queryKey: profileKey(id),
    queryFn: async () => (await api.profile(id)).data,
    enabled: id > 0,
    retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2,
  });
}

/**
 * `PATCH /me`, then everything that shows you reads again: the profile, and
 * /me itself so the dock's avatar follows (`refreshMe`; none in fixture mode).
 */
export function useUpdateMe(id: number) {
  const api = useApi();
  const qc = useQueryClient();
  const auth = useAuthMaybe();
  return useCallback(
    async (body: UpdateMe) => {
      await api.updateMe(body);
      await qc.invalidateQueries({ queryKey: profileKey(id) });
      auth?.refreshMe();
    },
    [api, qc, auth, id],
  );
}

/**
 * Make a personal link and mint its share URL — the list never carries one
 * (A9), so a new link needs the second call before it can be shared. The
 * screen's "Nyt link" and the group header's "Inviter til Theta med denne
 * gruppe" both go through here. A failed create throws; a failed mint does
 * NOT — the link exists then, and `url: null` says "share it from the list"
 * rather than inviting a retry that would make a second one.
 */
export function useNewInviteLink() {
  const api = useApi();
  const qc = useQueryClient();
  return async (groupIds: Group["id"][], label?: string, notifySignups = true): Promise<{ url: string | null }> => {
    // Only when off: a backend from before the switch rejects the unknown field (422).
    const link = (await api.createMyInviteLink({ groupIds, label, ...(notifySignups ? {} : { notifySignups: false }) })).data;
    void qc.invalidateQueries({ queryKey: myInviteLinksKey });
    try {
      return { url: (await api.myInviteLinkUrl(link.id)).data.url };
    } catch {
      return { url: null };
    }
  };
}

/**
 * The per-link notify switch (OSO-1271), saved at once like the web's: the list
 * shows the new position straight away; a failed save puts back the inverse (not
 * a snapshot, so two quick toggles end right) and rejects, for `SwitchRow` to
 * toast. A 404 (the link is gone) refetches the list instead.
 */
export function useSetInviteLinkNotify() {
  const api = useApi();
  const qc = useQueryClient();
  const patch = (id: number, notifySignups: boolean) =>
    qc.setQueryData<MyInviteLink[]>(myInviteLinksKey, (rows) => rows?.map((l) => (l.id === id ? { ...l, notifySignups } : l)));
  return async (id: number, notifySignups: boolean): Promise<void> => {
    await qc.cancelQueries({ queryKey: myInviteLinksKey });
    patch(id, notifySignups);
    try {
      await api.setMyInviteLinkNotify(id, notifySignups);
    } catch (e) {
      patch(id, !notifySignups);
      if (e instanceof ApiError && e.status === 404) void qc.invalidateQueries({ queryKey: myInviteLinksKey });
      else throw e;
    }
  };
}

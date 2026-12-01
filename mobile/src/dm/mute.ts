import { useCallback } from "react";

import { useAuthMaybe } from "../auth/AuthProvider";
import { useT } from "../i18n";
import common from "../i18n/messages/common";
import m from "../i18n/messages/dm";
import ui from "../i18n/messages/ui";
import { useActionSheet } from "../ui/ActionSheet";
import { useToast } from "../ui/Toast";
import { isMuted } from "./format";
import { useApi, usePatchConversation } from "./hooks";
import type { Conversation } from "./types";

/** "Slå lyd fra"'s timed choices, in hours (OSO-1640); the server takes up to a week. */
const MUTE_HOURS = [1, 8, 24];

/**
 * "SLÅ LYD FRA" AND BACK, ONE PICKER EVERYWHERE (OSO-1640): the inbox row's
 * menu and swipe, and Om samtalen. Muted, one tap turns the sound back on.
 * Not muted, the drawer asks for how long: an hour, eight, a day, or until
 * turned back on (the plain `muted: true` the app always sent). Shown at once
 * and put back, saying so, if the server refuses (a phone clock far behind can
 * put an end in the past); the badge is /me's, so it is read again.
 */
export function useMuteConversation(): (c: Conversation) => void {
  const api = useApi();
  const patch = usePatchConversation();
  const sheet = useActionSheet();
  const refreshMe = useAuthMaybe()?.refreshMe;
  const tm = useT(m);
  const tc = useT(common);
  const tu = useT(ui);
  const toast = useToast();
  return useCallback(
    (c: Conversation) => {
      const set = async (muted: boolean, hours?: number) => {
        const mutedUntil = hours ? new Date(Date.now() + hours * 3_600_000).toISOString() : null;
        patch(c.id, { muted, mutedUntil });
        await api.setMuted(c.id, muted, mutedUntil).catch(() => {
          patch(c.id, { muted: c.muted, mutedUntil: c.mutedUntil ?? null });
          toast(tu.changeNotSaved);
        });
        refreshMe?.();
      };
      if (isMuted(c)) return void set(false);
      sheet(tc.mute, [
        ...MUTE_HOURS.map((h) => ({ text: tm.muteFor(h), icon: "time-outline" as const, onPress: () => void set(true, h) })),
        { text: tm.muteUntilTurnedOn, icon: "notifications-off-outline", onPress: () => void set(true) },
      ]);
    },
    [api, patch, sheet, refreshMe, toast, tm, tc, tu],
  );
}

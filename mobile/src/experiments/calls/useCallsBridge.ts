import * as Application from "expo-application";
import * as SecureStore from "expo-secure-store";
import { useEffect, useSyncExternalStore } from "react";

import ThetaCalls, { type CallStateEvent, type VoipTokenEvent } from "../../../modules/theta-calls";
import { useAuthMaybe, type Me } from "../../auth/AuthProvider";
import { apiFetch } from "../../auth/http";
import { useLocale } from "../../i18n";
import { hapticsOn } from "../../ui/haptics";
import { callsOn } from "./available";
import { sessionFor, voipBody } from "./bridge";
import { deleteRow, savedVoip, VOIP_KEY } from "./voip";

// Calls whose thread was opened for a CallKit answer: once each, also when JS
// starts after the call did (a locked cold launch).
const opened = new Set<number>();

// The call this phone is in, for the RN surfaces (Task 7). Null when none.
let current: CallStateEvent | null = null;
const listeners = new Set<() => void>();
function setCurrent(e: CallStateEvent | null) {
  current = e && e.state !== "ended" ? e : null;
  listeners.forEach((f) => f());
}
function subscribe(f: () => void) {
  listeners.add(f);
  return () => {
    listeners.delete(f);
  };
}

export function useCurrentCall(): CallStateEvent | null {
  return useSyncExternalStore(subscribe, () => current);
}

/**
 * The app navigated (a link, a notification tap) while the call is full screen: it shrinks to its
 * floating window (spec §6.7). Nothing without a call; a build from before `minimise` ignores it.
 */
export function minimiseCall(): void {
  if (current === null || typeof ThetaCalls?.minimise !== "function") return;
  ThetaCalls.minimise().catch(() => {});
}

/**
 * The JS half of calls (OSO-1657), mounted once by the shell: the session copy
 * (R1), the VoIP token's registration while `calls` is on (R7), the call that
 * CallKit opened, and the current call.
 */
export function useCallsBridge({ me, openPath }: { me: Me | null; openPath: (path: string) => void }): void {
  const auth = useAuthMaybe();
  const state = auth?.state ?? { status: "signedOut" as const };
  const locale = useLocale();
  const session = sessionFor(state, me, locale, hapticsOn());
  const sessionKey = session ? JSON.stringify(session) : null;

  // Only when it changes: every /me poll is a new `me`.
  useEffect(() => {
    ThetaCalls?.setSession(sessionKey ? (JSON.parse(sessionKey) as typeof session) : null);
  }, [sessionKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const on = callsOn(me);
  const token = state.status === "signedIn" ? state.token : null;
  const userId = me?.id ?? null;
  useEffect(() => {
    if (!ThetaCalls || !on || !token || userId === null) return;
    let alive = true;
    const asked = new Set<string>();
    const register = async (e: VoipTokenEvent) => {
      // At most once per token per user, on this run and across launches.
      if (asked.has(e.token)) return;
      asked.add(e.token);
      const saved = await savedVoip();
      if (saved?.token === e.token && saved.userId === userId) return;
      const res = await apiFetch("/me/push-subscriptions", {
        method: "POST",
        token,
        body: voipBody(e, Application.applicationId),
        headers: { "Idempotency-Key": `voip-${e.token.slice(-24)}-${Date.now()}` },
      });
      const id = (res.body as { data?: { id?: string } } | null)?.data?.id;
      if (id === undefined) return;
      // Signed out or switched account meanwhile: taken back with the session that made it.
      if (!alive) return void deleteRow(String(id), token);
      if (saved && saved.userId === userId && saved.id !== String(id)) void deleteRow(saved.id, token);
      await SecureStore.setItemAsync(VOIP_KEY, JSON.stringify({ id: String(id), token: e.token, userId })).catch(() => {});
    };
    const first = ThetaCalls.currentVoipToken();
    if (first) void register(first);
    const sub = ThetaCalls.addListener("voipToken", (e) => void register(e));
    return () => {
      alive = false;
      sub.remove();
    };
  }, [on, token, userId]);

  // A call answered on the lock screen or in CallKit's banner: its thread under
  // the call. The event while JS runs; `currentCall()` when JS started after it.
  useEffect(() => {
    if (!ThetaCalls) return;
    const live = ThetaCalls.currentCall();
    if (live?.state === "active" && live.answeredOutside && !opened.has(live.callId)) {
      opened.add(live.callId);
      openPath(`/beskeder/${live.conversationId}`);
    }
    const sub = ThetaCalls.addListener("openConversation", ({ conversationId }) => {
      const id = ThetaCalls?.currentCall()?.callId;
      if (id !== undefined) opened.add(id);
      openPath(`/beskeder/${conversationId}`);
    });
    return () => sub.remove();
  }, [openPath]);

  useEffect(() => {
    if (!ThetaCalls) return;
    setCurrent(ThetaCalls.currentCall());
    const sub = ThetaCalls.addListener("callState", setCurrent);
    return () => sub.remove();
  }, []);
}

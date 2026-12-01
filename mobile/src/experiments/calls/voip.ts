import * as SecureStore from "expo-secure-store";

import { apiFetch } from "../../auth/http";

/** This phone's VoIP registration: the server's id, the PushKit token and whose it is (R7). */
export const VOIP_KEY = "theta.voip-subscription";
type SavedVoip = { id: string; token: string; userId: number };

export async function savedVoip(): Promise<SavedVoip | null> {
  const raw = await SecureStore.getItemAsync(VOIP_KEY).catch(() => null);
  try {
    const v = raw ? (JSON.parse(raw) as Partial<SavedVoip>) : null;
    return v?.id && v.token && typeof v.userId === "number" ? (v as SavedVoip) : null;
  } catch {
    return null;
  }
}

export const deleteRow = (id: string, token: string) =>
  apiFetch(`/me/push-subscriptions/${encodeURIComponent(id)}`, { method: "DELETE", token }).catch(() => {});

/**
 * Signed out (R7): the VoIP row goes with the session that made it, best-effort,
 * while that session still authenticates the DELETE.
 */
export async function forgetVoipSubscription(sessionToken: string | null): Promise<void> {
  const saved = await savedVoip();
  await SecureStore.deleteItemAsync(VOIP_KEY).catch(() => {});
  if (saved && sessionToken) await deleteRow(saved.id, sessionToken);
}

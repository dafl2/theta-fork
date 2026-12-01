import * as SecureStore from "expo-secure-store";

/**
 * The stored session token, telling "none stored" from "could not read"
 * (OSO-1657). SecureStore keeps it readable only while the phone is unlocked:
 * a VoIP push can launch the app on a locked phone, and a read refused there
 * is not a sign-out. `unreadable` waits for the app to come to the front.
 */
export type StoredSession = { status: "none" } | { status: "unreadable" } | { status: "found"; token: string };

export async function readStoredSession(key: string): Promise<StoredSession> {
  try {
    const token = await SecureStore.getItemAsync(key);
    return token ? { status: "found", token } : { status: "none" };
  } catch {
    return { status: "unreadable" };
  }
}

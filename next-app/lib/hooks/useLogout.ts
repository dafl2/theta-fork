import { useSyncExternalStore } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { logout } from "@/lib/api/session";

/**
 * A SIGN-OUT THE SERVER DID NOT CONFIRM (OSO-1616), and where it was to land.
 * A module store because the four places that sign out share one message:
 * `SignOutUnconfirmedDialog` in the root layout draws it.
 */
type Unconfirmed = {
  landOn: string | null;
  /** How many times in a row: a second failure looks the same, so it is said apart. */
  failures: number;
};
let unconfirmed: Unconfirmed | null = null;
const listeners = new Set<() => void>();
function setUnconfirmed(next: Unconfirmed | null) {
  unconfirmed = next;
  listeners.forEach((l) => l());
}
function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export const useUnconfirmedSignOut = () =>
  useSyncExternalStore(subscribe, () => unconfirmed, () => null);
/** For tests: no sign-out is waiting. */
export const __resetUnconfirmedSignOut = () => setUnconfirmed(null);

// Signs out and lands on /login. Shared by the header's profile menu (desktop)
// and the bottom of your own profile page (mobile, where the avatar is a plain
// link and there is no menu). `landOn: null` stays on the page, signed out
// (an event's sign-up page, OSO-785).
export function useLogout(landOn: string | null = "/login") {
  const router = useRouter();
  const queryClient = useQueryClient();

  return async function handleLogout() {
    // `DELETE /sessions/current` revokes THE ROW THIS REQUEST AUTHENTICATED
    // WITH, whichever carrier it arrived on. There is no handle in the path —
    // the legacy `DELETE /session/{username}` had one, and the session cookie
    // is HttpOnly so the client could never have checked they matched.
    try {
      await logout(queryClient);
    } catch {
      // Not confirmed: the session may still be alive, so nothing here may
      // look signed out. The dialog offers to try again.
      setUnconfirmed({ landOn, failures: (unconfirmed?.failures ?? 0) + 1 });
      return;
    }
    setUnconfirmed(null);
    if (landOn) router.push(landOn);
    router.refresh();
  };
}

import * as SecureStore from "expo-secure-store";
import { useSyncExternalStore } from "react";

/**
 * WHICH GROUPS HAVE THEIR SUB-GROUPS FOLDED IN, in the Grupper tab (OSO-1309,
 * spec D16): remembered on this phone, as Udseende's choices are
 * (settings/appearance.ts), in SecureStore as a JSON array of group ids, read
 * synchronously the first time it is asked for. Unfolded is the default, and
 * what the list shows whenever the store cannot be read (the web preview has
 * none); a fold that cannot be written still holds until the app restarts.
 * The web keeps its own in localStorage (next-app/lib/menuFolds.ts).
 */
const KEY = "theta.groupFolds";
/** The most ids kept; the oldest fold goes first. */
const MAX_IDS = 100;

let folds: ReadonlySet<number> | null = null;
const listeners = new Set<() => void>();

function stored(): number[] {
  try {
    const v: unknown = JSON.parse(SecureStore.getItem(KEY) ?? "[]");
    return Array.isArray(v) ? v.filter((id): id is number => typeof id === "number") : [];
  } catch {
    return [];
  }
}

function current(): ReadonlySet<number> {
  folds ??= new Set(stored());
  return folds;
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Fold a group's sub-groups in, or out again. */
export function toggleGroupFold(id: number) {
  const ids = [...current()];
  const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(-MAX_IDS);
  folds = new Set(next);
  try {
    SecureStore.setItem(KEY, JSON.stringify(next));
  } catch {
    // Held until the app restarts.
  }
  for (const listener of listeners) listener();
}

/** The ids of the groups whose sub-groups are folded in. */
export function useGroupFolds(): ReadonlySet<number> {
  return useSyncExternalStore(subscribe, current, current);
}

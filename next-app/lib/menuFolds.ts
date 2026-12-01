import { useMemo, useSyncExternalStore } from "react";

/**
 * WHICH GROUPS HAVE THEIR SUB-GROUPS FOLDED IN, in the side menu (OSO-1309,
 * spec D16): remembered per browser, in localStorage, as a JSON array of
 * group ids. Unfolded is the default, and it is what the menu draws whenever
 * the storage cannot be read (a private window, blocked site data): every
 * access is in try/catch. A fold made where the storage cannot be written
 * still holds for this tab (`memory`).
 *
 * Read after hydration (`useSyncExternalStore` with an empty server
 * snapshot), as the side menu's remembered row counts are.
 */
const KEY = "theta.sideMenu.folds";
/** The most ids kept; the oldest fold goes first. */
const MAX_IDS = 100;

let memory: string | null = null;
const listeners = new Set<() => void>();

function read(): string {
  if (memory !== null) return memory;
  try {
    return localStorage.getItem(KEY) ?? "";
  } catch {
    return "";
  }
}

function parse(raw: string): number[] {
  try {
    const v: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(v) ? v.filter((id): id is number => typeof id === "number") : [];
  } catch {
    return [];
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Fold a group's sub-groups in, or out again. */
export function toggleFold(id: number) {
  const ids = parse(read());
  const next = ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id].slice(-MAX_IDS);
  memory = JSON.stringify(next);
  try {
    localStorage.setItem(KEY, memory);
  } catch {
    // Held for this tab only.
  }
  for (const listener of listeners) listener();
}

/** Unfold these groups (the ancestors of the group you are in), and tell no one when none was folded. */
export function unfoldGroups(ids: readonly number[]) {
  const stored = parse(read());
  const next = stored.filter((x) => !ids.includes(x));
  if (next.length === stored.length) return;
  memory = JSON.stringify(next);
  try {
    localStorage.setItem(KEY, memory);
  } catch {
    // Held for this tab only.
  }
  for (const listener of listeners) listener();
}

/** The ids of the groups whose sub-groups are folded in. */
export function useMenuFolds(): ReadonlySet<number> {
  const raw = useSyncExternalStore(subscribe, read, () => "");
  return useMemo(() => new Set(parse(raw)), [raw]);
}

/** For tests: forget every fold, here and in the storage. */
export function __resetMenuFolds() {
  memory = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    // nothing stored
  }
}

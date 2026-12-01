import { useSyncExternalStore } from "react";
import { useHydrated } from "./useHydrated";

/**
 * How often Cmd/Ctrl+Enter has been used, so its hint can retire.
 */
const USES_KEY = "theta:submit-shortcut-uses";
const LEARNED_AFTER = 3;

// A tiny external store so every mounted hint retires at the same moment — the
// counter is written by RichTextInput, but read by hints rendered elsewhere.
let uses = -1; // -1 = not yet read
const listeners = new Set<() => void>();

function readUses(): number {
  if (uses < 0) {
    try {
      uses = Number(localStorage.getItem(USES_KEY)) || 0;
    } catch {
      // localStorage unavailable (privacy mode) — treat as never used.
      uses = 0;
    }
  }
  return uses;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function recordSubmitShortcutUse(): void {
  uses = readUses() + 1;
  try {
    localStorage.setItem(USES_KEY, String(uses));
  } catch {
    // Ignore write failures (quota, privacy mode).
  }
  listeners.forEach((l) => l());
}

/** Tests only: forget the cached counter (it is read from storage once). */
export function resetSubmitShortcutUsesForTests(): void {
  uses = -1;
}

const learnedOnServer = () => LEARNED_AFTER;

/**
 * Whether this device has a keyboard and a precise pointer — where the submit
 * shortcuts mean anything. Exported for the Enter-to-send check, which asks it
 * at the keystroke.
 */
export function hasKeyboardPointer(): boolean {
  // (jsdom has no matchMedia; assume a keyboard when we can't tell.)
  return (
    typeof window.matchMedia !== "function" ||
    window.matchMedia("(hover: hover) and (pointer: fine)").matches
  );
}

function platformModKey(): string | null {
  // A touch-only device has no Cmd/Ctrl key — the hint would be pure noise.
  if (!hasKeyboardPointer()) return null;
  return /Mac|iPhone|iPad|iPod/.test(navigator.userAgent) ? "⌘" : "Ctrl";
}

/**
 * The platform label for the submit shortcut's modifier, plus whether the
 * teaching hint is still worth showing.
 *
 * `modKey` is null during server render and hydration, and on touch-only
 * devices where there is no modifier key to press.
 */
export function useSubmitShortcut(): { modKey: string | null; showHint: boolean } {
  const mounted = useHydrated();
  const timesUsed = useSyncExternalStore(subscribe, readUses, learnedOnServer);

  const modKey = mounted ? platformModKey() : null;
  return { modKey, showHint: modKey !== null && timesUsed < LEARNED_AFTER };
}

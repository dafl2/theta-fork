import { useSyncExternalStore } from "react";
import { AccessibilityInfo } from "react-native";

/**
 * Whether a screen reader is on, as last known: read once at app start and
 * kept current by one listener, so a screen mounted later starts from the
 * right answer instead of drawing once as if none were on.
 */
let on = false;
const listeners = new Set<() => void>();
const set = (v: boolean) => {
  if (v === on) return;
  on = v;
  listeners.forEach((l) => l());
};
// A change event is newer than the start's read: a read that answers after one is stale.
let changed = false;
AccessibilityInfo.isScreenReaderEnabled().then((v) => changed || set(v), () => {});
AccessibilityInfo.addEventListener("screenReaderChanged", (v: boolean) => {
  changed = true;
  set(v);
});
const subscribe = (l: () => void) => (listeners.add(l), () => void listeners.delete(l));
const get = () => on;

/** Is a screen reader (VoiceOver, TalkBack) on? Followed as it is turned on or off. */
export function useScreenReader(): boolean {
  return useSyncExternalStore(subscribe, get, get);
}

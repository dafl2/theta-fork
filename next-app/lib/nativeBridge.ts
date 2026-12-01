import { useSyncExternalStore } from "react";

/**
 * TALKING TO THE NATIVE SHELL, AND ONLY WHEN IT SAID IT LISTENS.
 *
 * The Expo shell (`mobile/`) injects `window.ReactNativeWebView` and, before
 * the page's own scripts run, `<html data-native-caps="…">`: a space-separated
 * list of the messages this build of the app understands (spec
 * 2026-09-24-native-feed §3.2). The web reaches prod before every phone has the
 * app update that knows a new message, and an older bundle reads any unknown
 * message as a route change and throws on its missing `path` — the lesson of
 * `data-native-menus` (`nativeMenu.ts`, which predates this list and keeps its
 * own attribute). So nothing new is posted unless its token is present.
 *
 * Where the answer changes what is DRAWN, prefer CSS — the `native-composer:`
 * variant in `globals.css` — because the attribute is there before first paint
 * and a server render cannot know it. `useNativeCap` is for when the answer
 * decides what is MOUNTED (and fetched).
 */
type ShellWindow = Window & { ReactNativeWebView?: { postMessage: (data: string) => void } };

export function nativeBridge() {
  return typeof window === "undefined" ? undefined : (window as ShellWindow).ReactNativeWebView;
}

export function hasNativeCap(token: string): boolean {
  if (!nativeBridge()) return false;
  return (document.documentElement.dataset.nativeCaps ?? "").split(/\s+/).includes(token);
}

/** Posts `message` if the shell announced `cap`; answers whether it did. */
export function postNative(cap: string, message: object): boolean {
  if (!hasNativeCap(cap)) return false;
  nativeBridge()!.postMessage(JSON.stringify(message));
  return true;
}

// The attribute is set once, before the page loads, and never changes.
const noSubscription = () => () => {};

/** Any WebView of the app, whatever it announces. */
export function useInNativeShell(): boolean {
  return useSyncExternalStore(noSubscription, () => !!nativeBridge(), () => false);
}

/** `false` on the server and through hydration, then the real answer. */
export function useNativeCap(token: string): boolean {
  return useSyncExternalStore(noSubscription, () => hasNativeCap(token), () => false);
}

/**
 * THE COMPOSER FRAME'S TWO MESSAGES (`composer`). The native frame opens
 * `/grupper/{slug}/skriv` and `…/opslag/{id}/rediger` with `?ramme=1`, asks
 * "Kassér opslag?" only while the page says it is dirty, and closes itself on
 * `posted` — so the page must not navigate then. The pages send these only
 * when they were opened with `ramme=1`: the capability says the app can host
 * the frame, not that this page is in it. `reportPosted` answers `false`
 * outside the app, where the page does navigate. Module-level, so a component can hand
 * `reportComposerDirty` to an effect without it changing identity per render.
 */
export function reportComposerDirty(dirty: boolean) {
  postNative("composer", { type: "composer", dirty });
}

export function reportPosted(postId: number, slug: string): boolean {
  return postNative("composer", { type: "posted", postId, slug });
}

/**
 * THE APP'S PIN PICKER (`pin-picker`, `/kort/naal`). "Brug" hands the chosen
 * place back to the form that opened the picker: a pin (`point`, `address`; both
 * null for none) and, in a group's picker (`?mode=group`), the area `token`
 * (null for none; with a pin it is the area the group had, which the server
 * replaces with the pin's kommune). Answers `false` outside an app that knows the message.
 */
export function reportPin(point: { lat: number; lng: number } | null, address: string | null, token?: string | null): boolean {
  return postNative("pin-picker", { type: "pin", point, address, ...(token !== undefined ? { token } : {}) });
}

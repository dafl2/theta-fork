"use client";

import { useSyncExternalStore } from "react";

/**
 * CHANNEL MODE — the Eksperimentelt page's Slack-style layout (OSO-855)
 *
 * A THROWAWAY PROTOTYPE: groups as channels in a sidebar, no global feed. It
 * is built to be deleted in one go — this file, `components/channels/`,
 * `app/gruppe-kanal/` and the `useChannelMode()` call sites grep out together.
 *
 * AN EXPERIMENT LIKE THE OTHERS (`experiments/core.ts`): granted on `/admin`,
 * switched on by the person, both on the server (OSO-1077). Its own store on
 * top, because the shell and the redirects must follow the switch without each
 * reading `/me`, and the pre-paint boot script (`channelBoot.ts`) needs the
 * answer before any of our JavaScript has run. So this browser keeps a COPY of
 * the server's opt-in in `localStorage` (`BOOT_HINT_KEY`), which `ChannelShell`
 * rewrites from every `/me`; the copy is never the decision.
 *
 * Never on inside the native app: its feed, group and DM screens are native
 * and would not follow, and the web tabs that would are the ones a member
 * least expects to change.
 *
 * `false` on the server and through hydration; the root layout's boot script
 * marks the page before first paint instead (`experiments/channels/channelBoot.ts`),
 * so a member with the mode on does not see the ordinary layout first.
 */

const LAST_CHANNEL_KEY = "theta-last-channel";
/** What the boot script reads; it was the per-browser opt-in itself before OSO-1077. */
const BOOT_HINT_KEY = "theta:experiment:channels";

const listeners = new Set<() => void>();

function isNativeShell(): boolean {
  return document.documentElement.hasAttribute("data-native-shell");
}

/**
 * The stored copy of the opt-in, now — for code that runs after hydration.
 * Not the mode: that also needs the grant (`useChannelMode`).
 */
export function readChannelMode(): boolean {
  try {
    return !isNativeShell() && localStorage.getItem(BOOT_HINT_KEY) === "on";
  } catch {
    return false;
  }
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  // Another tab flipping the switch.
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * THE GRANT (OSO-856), held here rather than read from `/me` by every caller.
 *
 * `useChannelMode()` sits in a dozen ordinary components (the seams); reading
 * `/me` in each would give all of them a data dependency they did not have,
 * and every one of their tests a mock to grow. So `ChannelShell` — mounted
 * once, in the root layout — reads `/me` and hands the answer in, and
 * everything else stays a plain store read. `undefined` until it has.
 */
let granted: boolean | undefined;

export function setChannelModeGrant(next: boolean | undefined): void {
  if (next === granted) return;
  granted = next;
  listeners.forEach((l) => l());
}

function readMode(): boolean {
  return readChannelMode() && granted === true;
}

/** On only with BOTH halves: the grant, and the opt-in. */
export function useChannelMode(): boolean {
  return useSyncExternalStore(subscribe, readMode, () => false);
}

export function useChannelModeGranted(): boolean | undefined {
  return useSyncExternalStore(subscribe, () => granted, () => undefined);
}

/**
 * Keeps this browser's copy of the server's opt-in (see the header). Never
 * "on" inside the app, where the mode reads off: the boot script would mark
 * every page there and hold it back until hydration.
 */
export function setChannelMode(on: boolean): void {
  try {
    if (on && !isNativeShell()) localStorage.setItem(BOOT_HINT_KEY, "on");
    else localStorage.removeItem(BOOT_HINT_KEY);
  } catch {
    // No storage: the mode reads off in this browser, as it always has here.
  }
  listeners.forEach((l) => l());
}

export function rememberChannel(slug: string): void {
  try {
    localStorage.setItem(LAST_CHANNEL_KEY, slug);
  } catch {
    // Landing falls back to the first favourite.
  }
}

export function lastChannel(): string | null {
  try {
    return localStorage.getItem(LAST_CHANNEL_KEY);
  } catch {
    return null;
  }
}

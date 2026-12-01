"use client";

import { useCallback, useSyncExternalStore } from "react";

/** Tailwind's `lg`, spelled here because CSS is the only other place it exists. */
const DESKTOP = "(min-width: 64rem)";
export const REDUCED_MOTION = "(prefers-reduced-motion: reduce)";
/** globals.css's `short:` variant: a phone on its side in the browser, or a window as short (WCAG 1.3.4). */
export const SHORT = "(max-height: 32rem)";
/**
 * A PHONE: under Tailwind's `sm` (`max-sm:`), the width the emoji picker has
 * drawn its bottom sheet below since OSO-638 — or a phone on its side
 * (`SHORT`), wider than `sm` but with no room under a ⋮ for its menu. There,
 * short lists of choices open in the one drawer (`ui/Drawer`) and tasks with
 * typing get their own page; on a tablet and a computer a menu stays by its
 * button and a short task is a dialog.
 */
export const PHONE = `(max-width: 639px), ${SHORT}`;

/**
 * Whether a media query matches, kept current. False on the server and for the
 * first client render — so it is for deciding what to FETCH or how long to
 * wait, never for deciding what to draw, which would flash.
 *
 * `matchMedia` can be absent in an old embedded WebView — see the same guard
 * in `SiteHeader`. Without it the answer simply stays false.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      if (typeof window.matchMedia !== "function") return () => {};
      const mq = window.matchMedia(query);
      mq.addEventListener("change", onChange);
      return () => mq.removeEventListener("change", onChange);
    },
    [query],
  );
  const snapshot = useCallback(
    () => typeof window.matchMedia === "function" && window.matchMedia(query).matches,
    [query],
  );
  return useSyncExternalStore(subscribe, snapshot, () => false);
}

/** True at `lg` and wider. */
export function useIsDesktop(): boolean {
  return useMediaQuery(DESKTOP);
}

/**
 * Whether this is a phone (`PHONE`), asked once — when something opens. No
 * `matchMedia` (jsdom, an old WebView) is not a phone.
 */
export function isPhone(): boolean {
  return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia(PHONE).matches;
}

/** True when the person has asked their system for less motion. */
export function usePrefersReducedMotion(): boolean {
  return useMediaQuery(REDUCED_MOTION);
}

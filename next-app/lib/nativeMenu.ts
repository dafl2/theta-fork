import { useEffect, useRef, type RefObject } from "react";
import { nativeBridge } from "./nativeBridge";

/**
 * A LONG-PRESS THAT OPENS THE APP'S OWN MENU, inside the native shell.
 *
 * In a browser a long-press is the browser's: text selection, a link preview,
 * "Save image". In the app that reads as a web page, so where the shell is
 * present and announces the menu (`data-native-menus`, see below) the
 * page detects the press itself and hands the shell a DESCRIPTION of a menu —
 * which actions, which reaction is mine, where the element is. The shell draws
 * it natively and answers with the key that was picked.
 *
 * THE PAGE DECIDES THE ACTIONS, THE SHELL ONLY DRAWS THEM. What a viewer may do
 * to a post is `post.can`, which only the page has; a copy of that rule in the
 * app would be the copy that drifts. The exceptions are `copy` and `share`,
 * which carry their payload and never come back: the app has the clipboard and
 * the share sheet, and a clipboard write from an injected script is not a user
 * gesture, so the page could not do them anyway.
 *
 * Outside the shell this hook does nothing, and the browser keeps its own.
 */
export type NativeMenuAction = {
  key: string;
  label: string;
  destructive?: boolean;
  /** Handled by the app: this text goes on the clipboard. */
  copy?: string;
  /** Handled by the app: this URL goes to the share sheet. */
  share?: string;
};

export type NativeMenu = {
  /** The quick-reaction bar; left out where the viewer may not react. */
  reactions?: { options: string[]; current: string | null };
  actions: NativeMenuAction[];
};

/** What the shell answers with: an action's key, or `react` with the emoji. */
export type NativeMenuSelection = { key: string; emoji?: string };

export const NATIVE_MENU_EVENT = "theta:native-menu";

const HOLD_MS = 450;
/** Further than this and it is a scroll, not a press. */
const SLOP_PX = 10;
/**
 * Where a press never becomes a menu: the controls that own their own touch,
 * and the overlays opened over the element — an open ⋮ menu, a dialog, the
 * flag form (`data-own-touch`). A button held a moment too long there would
 * otherwise open this menu and lose its click to `swallowClick`.
 */
const OWN_TOUCH =
  "input, textarea, select, [contenteditable='true'], video, audio, [role='menu'], [role='dialog'], [data-own-touch]";

/**
 * Not merely "in the app": the shell must ANNOUNCE the menu
 * (`data-native-menus`, `mobile/src/bridge.ts`). A `menu` message is new, and
 * an app whose bundle predates it reads any unknown message as a route change
 * and throws on its missing `path` — the web reaches prod before every phone
 * has picked up the EAS Update that knows the message.
 */
export function nativeMenusSupported(): boolean {
  return typeof document !== "undefined" && document.documentElement.dataset.nativeMenus === "1";
}

let nextId = 1;

export function useNativeLongPress<T extends HTMLElement>(
  ref: RefObject<T | null>,
  build: () => NativeMenu | null,
  onSelect: (selection: NativeMenuSelection) => void,
) {
  // Latest-callback refs: the card re-renders on every poll tick, and the
  // listeners below should not be torn down and re-added for each one.
  const buildRef = useRef(build);
  const selectRef = useRef(onSelect);
  useEffect(() => {
    buildRef.current = build;
    selectRef.current = onSelect;
  });

  useEffect(() => {
    const el = ref.current;
    const bridge = nativeBridge();
    if (!el || !bridge || !nativeMenusSupported()) return;

    let timer: ReturnType<typeof setTimeout> | null = null;
    let start = { x: 0, y: 0 };
    let openId: number | null = null;

    // Listening to the page's scroll only while a press is being timed: a feed
    // is a hundred cards, and all of them listening all the time is a hundred
    // handlers per scroll frame for the one that might be held.
    const cancel = () => {
      if (timer) clearTimeout(timer);
      timer = null;
      window.removeEventListener("scroll", cancel);
    };

    // The finger lifting after the menu opened would otherwise land as a tap
    // on whatever was under it — a link, an image that opens the lightbox.
    // WebKit usually sends no such click at all, so the next touch disarms it:
    // a real tap after the menu closes must not be the one that is eaten.
    let unswallow: (() => void) | null = null;
    const swallowClick = () => {
      const swallow = (e: Event) => {
        e.preventDefault();
        e.stopPropagation();
        unswallow?.();
      };
      el.addEventListener("click", swallow, { capture: true });
      const timeout = setTimeout(() => unswallow?.(), 800);
      unswallow = () => {
        el.removeEventListener("click", swallow, { capture: true });
        clearTimeout(timeout);
        unswallow = null;
      };
    };

    const fire = () => {
      cancel();
      const menu = buildRef.current();
      if (!menu || (menu.actions.length === 0 && !menu.reactions)) return;
      const r = el.getBoundingClientRect();
      openId = nextId++;
      swallowClick();
      bridge.postMessage(
        JSON.stringify({
          type: "menu",
          id: openId,
          rect: { x: r.left, y: r.top, width: r.width, height: r.height },
          ...menu,
        }),
      );
    };

    const onTouchStart = (e: TouchEvent) => {
      cancel();
      unswallow?.();
      if (e.touches.length !== 1) return;
      if ((e.target as Element | null)?.closest(OWN_TOUCH)) return;
      start = { x: e.touches[0].clientX, y: e.touches[0].clientY };
      timer = setTimeout(fire, HOLD_MS);
      window.addEventListener("scroll", cancel, { passive: true });
    };
    const onTouchMove = (e: TouchEvent) => {
      if (!timer) return;
      const t = e.touches[0];
      if (Math.hypot(t.clientX - start.x, t.clientY - start.y) > SLOP_PX) cancel();
    };
    // Android's WebView turns a long-press into `contextmenu` and would open
    // its own selection on top of ours.
    const onContextMenu = (e: Event) => e.preventDefault();

    const onPick = (e: Event) => {
      const detail = (e as CustomEvent<NativeMenuSelection & { id: number }>).detail;
      if (!detail || detail.id !== openId) return;
      openId = null;
      selectRef.current({ key: detail.key, emoji: detail.emoji });
    };

    el.addEventListener("touchstart", onTouchStart, { passive: true });
    el.addEventListener("touchmove", onTouchMove, { passive: true });
    el.addEventListener("touchend", cancel);
    el.addEventListener("touchcancel", cancel);
    el.addEventListener("contextmenu", onContextMenu);
    window.addEventListener(NATIVE_MENU_EVENT, onPick);
    return () => {
      cancel();
      unswallow?.();
      el.removeEventListener("touchstart", onTouchStart);
      el.removeEventListener("touchmove", onTouchMove);
      el.removeEventListener("touchend", cancel);
      el.removeEventListener("touchcancel", cancel);
      el.removeEventListener("contextmenu", onContextMenu);
      window.removeEventListener(NATIVE_MENU_EVENT, onPick);
    };
  }, [ref]);
}

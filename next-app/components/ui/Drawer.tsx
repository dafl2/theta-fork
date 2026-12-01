"use client";

import {
  useEffect,
  useId,
  useLayoutEffect,
  useCallback,
  useRef,
  useState,
  useSyncExternalStore,
  type PointerEvent,
  type ReactNode,
  type SyntheticEvent,
} from "react";
import { createPortal } from "react-dom";
import { usePathname } from "next/navigation";
import {
  drawerSettled,
  drawerState,
  releaseDrawer,
  requestDrawer,
  setDrawerSlot,
  subscribeToDrawer,
} from "@/lib/drawer";
import { useModalSurface } from "@/lib/hooks/useModalSurface";
import { isPhone } from "@/lib/hooks/useIsDesktop";
import { useHydrated } from "@/lib/hooks/useHydrated";
import { ESCAPE_LAYER } from "@/lib/hooks/useEscapeLayer";
import { cn } from "./cn";
import { CloseButton } from "./CloseButton";

/**
 * THE DRAWER FROM THE BOTTOM, on a phone — one for the whole site (`lib/drawer`).
 *
 * A caller renders `<Drawer open onClose title>` where it would have rendered
 * a menu's panel or a popover, and its content is drawn into the one panel
 * the `DrawerHost` keeps at the root. A PORTAL, so the content stays in its
 * caller's React tree: its context, its state and its key handlers (the
 * menu's arrow keys bubble up to `ActionMenu` as before) are where they were.
 *
 * Asked for while another drawer is up, it waits: that one goes down first,
 * and this one comes up when it is (`requestDrawer`). Its content is drawn
 * for as long as the panel shows it, including on the way down, so the
 * drawer leaves as it looked.
 */
export function Drawer({
  open,
  onClose,
  title,
  titleHidden = false,
  onShown,
  onGone,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** Names the drawer; drawn at its top unless `titleHidden`. */
  title: string;
  /** A menu is named by its button: the title is then for a screen reader only. */
  titleHidden?: boolean;
  /** Once the content is in the panel — where a menu puts focus on its first row. */
  onShown?: () => void;
  /** Closed and all the way down (or let go of before it came up): `useDrawerChoice`'s `drawerGone`. */
  onGone?: () => void;
  children: ReactNode;
}) {
  const id = useId();
  const path = usePathname();
  const closeRef = useRef(onClose);
  const shownRef = useRef(onShown);
  const goneRef = useRef(onGone);
  useEffect(() => {
    closeRef.current = onClose;
    shownRef.current = onShown;
    goneRef.current = onGone;
  });

  useEffect(() => {
    if (!open) return;
    requestDrawer({ id, close: () => closeRef.current(), path });
    return () => releaseDrawer(id);
  }, [open, id]); // eslint-disable-line react-hooks/exhaustive-deps -- the page it opens on, not one it is moved to

  /**
   * A DRAWER WHOSE OWNER UNMOUNTS IT — `{open && <Drawer open …>}`, the usual
   * way to write a dialog — takes its content with it, and the panel would
   * slide down empty. So a still copy of what it showed is left in the panel
   * for the way down (inert, and hidden from a screen reader), and the host
   * clears it once the drawer is down. A layout effect's cleanup, because it
   * runs before React takes the content out of the panel.
   */
  useLayoutEffect(
    () => () => {
      const { shown, slot } = drawerState();
      if (shown?.id !== id || !slot) return;
      const still = document.createElement("div");
      still.dataset.drawerStill = "";
      still.setAttribute("inert", "");
      still.setAttribute("aria-hidden", "true");
      for (const node of Array.from(slot.childNodes)) still.appendChild(node.cloneNode(true));
      slot.appendChild(still);
    },
    [id],
  );

  const state = useSyncExternalStore(subscribeToDrawer, drawerState, drawerState);
  const mine = state.shown?.id === id;
  const up = mine && !state.leaving;
  useEffect(() => {
    if (up) shownRef.current?.();
  }, [up]);
  // Neither on screen nor waiting, and not asked for: the owner may let go.
  const waiting = state.next?.id === id;
  useEffect(() => {
    if (!open && !mine && !waiting) goneRef.current?.();
  }, [open, mine, waiting]);

  if (!mine || !state.slot) return null;
  return createPortal(
    /**
     * NOTHING IN THE DRAWER REACHES ITS OWNER. A portal hands its React events
     * to the tree it was rendered from, so two taps on a menu row bubbled into
     * the post card's double-tap ❤️, and a press reached a comment's or a chat
     * bubble's long-press. Stopped here; what the content needs (a menu's arrow
     * keys) it handles inside. The document's own listeners still hear every
     * key: the app's React root is the document.
     */
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- not a control: it only keeps the drawer's events from the owner's tree
    <div
      onClick={stop}
      onDoubleClick={stop}
      onContextMenu={stop}
      onPointerDown={stop}
      onPointerUp={stop}
      onPointerMove={stop}
      onPointerCancel={stop}
      onMouseDown={stop}
      onMouseUp={stop}
      onTouchStart={stop}
      onTouchEnd={stop}
      onTouchMove={stop}
      onKeyDown={stop}
      onKeyUp={stop}
    >
      <h2
        id={DRAWER_TITLE_ID}
        className={titleHidden ? "sr-only" : "px-5 pb-2 text-base font-semibold text-foreground break-words hyphens-auto"}
      >
        {title}
      </h2>
      {children}
    </div>,
    state.slot,
  );
}

/**
 * THE DRAWER OR THE POPOVER — the one rule for everything that is a popover
 * by its button from `sm` up and the one drawer on a phone: a menu, the emoji
 * pickers, who reacted, a list of groups to share in.
 *
 * Asked each time `open` turns true (`isPhone`), while rendering, so the
 * first frame of an open menu is already the right one and effects that
 * measure it find it there. Never while hydrating: the server cannot ask,
 * so a menu the page arrives with open waits for hydration to finish
 * (`useHydrated`) and only then picks — nothing is drawn until it has.
 * Kept after closing, so a drawer on its way down keeps its content, until
 * the `<Drawer>` says it is down (`drawerGone`, passed as its `onGone`).
 *
 * `drawer`: render the `<Drawer open={open}>`. `popover`: the popover is open
 * now — draw it, and only then let `useDismissable` close it on an outside
 * click (the drawer is drawn outside the caller, so every tap in it would be
 * "outside", and it answers its own scrim and Escape).
 */
export function useDrawerChoice(open: boolean, drawerHere: () => boolean = isPhone): {
  drawer: boolean;
  popover: boolean;
  drawerGone: () => void;
} {
  const hydrated = useHydrated();
  const [phone, setPhone] = useState<boolean | null>(null);
  // Closed and down: the `<Drawer>` is let go of, not kept subscribed until
  // the next opening (which asks again anyway).
  const drawerGone = useCallback(() => setPhone((p) => (p === true ? null : p)), []);
  const [asked, setAsked] = useState(false);
  if (open && !asked && hydrated) {
    setAsked(true);
    setPhone(drawerHere());
  } else if (!open && asked) {
    setAsked(false);
  }
  return { drawer: phone === true, popover: open && asked && phone === false, drawerGone };
}

const DRAWER_TITLE_ID = "drawer-title";

const stop = (e: SyntheticEvent) => e.stopPropagation();

/** How far the handle has to be pulled down to close the drawer. */
const SWIPE_CLOSE_PX = 64;

/**
 * THE PANEL ITSELF, once, at the root of the page. Always in the document —
 * hidden while no drawer is open — so the body a `Drawer` draws into exists
 * before the first one asks for it.
 *
 * A MODAL, through `useModalSurface`: focus moves in, Tab stays in, Escape
 * closes, and focus goes back to what opened it. Ranked over the lightbox
 * (`ESCAPE_LAYER.drawer`), as it is drawn over it: a comment's menu opens
 * from inside the lightbox.
 *
 * DOWN IS WHEN THE SLIDE HAS ENDED (`animationend`), so the next drawer never
 * comes up over this one. With reduced motion there is no slide and no end to
 * wait for: the panel has no running animation, and is down at once.
 */
export function DrawerHost() {
  const state = useSyncExternalStore(subscribeToDrawer, drawerState, () => EMPTY);
  const visible = state.shown != null;
  const open = visible && !state.leaving;
  const panelRef = useModalSurface<HTMLDivElement>({
    open,
    onClose: () => state.shown?.close(),
    layer: ESCAPE_LAYER.drawer,
  });
  const close = () => state.shown?.close();

  /**
   * ANOTHER PAGE (Back, a link): a drawer goes with the page it was asked for
   * on, as Native's does — an owner that lives on (a layout's menu) is told
   * to close, and so is one waiting behind it. One the new page asks for is
   * on the new page.
   */
  const path = usePathname();
  useEffect(() => {
    const { shown, leaving, next } = drawerState();
    if (shown && !leaving && shown.path !== path) shown.close();
    if (next && next.path !== path) next.close();
  }, [path]);

  useLayoutEffect(() => {
    if (!state.leaving) return;
    const panel = panelRef.current;
    const running = panel
      ?.getAnimations?.()
      .some((a) => (a as CSSAnimation).animationName === DRAWER_OUT && (a.playState === "running" || a.pending));
    if (!running || !panel) {
      drawerSettled();
      return;
    }
    /**
     * THE WAY DOWN'S OWN END, and only that. Closed mid-way up, the slide up
     * is cancelled for the slide down (WebKit says so with `animationcancel`),
     * and reading that as "down" hid the panel at once and brought the next
     * drawer straight up. A slide down that is itself cancelled is down.
     */
    const down = (e: Event) => {
      if (e.target === panel && (e as AnimationEvent).animationName === DRAWER_OUT) drawerSettled();
    };
    panel.addEventListener("animationend", down);
    panel.addEventListener("animationcancel", down);
    return () => {
      panel.removeEventListener("animationend", down);
      panel.removeEventListener("animationcancel", down);
    };
  }, [state.leaving, panelRef]);

  // Once down, the still copy an unmounted drawer left behind goes too, and
  // the place a swipe let go of.
  useLayoutEffect(() => {
    if (state.leaving) return;
    if (panelRef.current) panelRef.current.style.transform = "";
    for (const still of Array.from(state.slot?.querySelectorAll(":scope > [data-drawer-still]") ?? [])) still.remove();
  }, [state.leaving, state.shown, state.slot, panelRef]);

  // A swipe down on the handle: the panel follows the finger, and past
  // SWIPE_CLOSE_PX it closes; short of it, it springs back.
  const drag = useRef<{ y: number; dy: number } | null>(null);
  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (!open || (e.target as HTMLElement).closest("button")) return;
    drag.current = { y: e.clientY, dy: 0 };
    e.currentTarget.setPointerCapture?.(e.pointerId);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag.current || !panelRef.current) return;
    drag.current.dy = Math.max(0, e.clientY - drag.current.y);
    panelRef.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  // Let go past the mark, the panel goes down from where the finger left
  // it: the slide down has no start of its own, so it starts from this
  // transform, which stays until the panel is down.
  const onPointerEnd = () => {
    const dy = drag.current?.dy ?? 0;
    drag.current = null;
    if (dy > SWIPE_CLOSE_PX) {
      close();
      setSwiped((n) => n + 1);
    } else if (panelRef.current) panelRef.current.style.transform = "";
  };
  /**
   * AN OWNER MAY SAY NO — a form busy saving holds its drawer open. After the
   * close was asked for, the owner's own effects have run (they come before
   * this one), so the store already says whether it is on its way down; if
   * not, the panel springs back rather than staying pushed down.
   */
  const [swiped, setSwiped] = useState(0);
  useEffect(() => {
    if (swiped === 0 || drawerState().leaving) return;
    if (panelRef.current) panelRef.current.style.transform = "";
  }, [swiped, panelRef]);

  return (
    <>
      {visible && (
        // eslint-disable-next-line jsx-a11y/click-events-have-key-events, jsx-a11y/no-static-element-interactions -- the scrim; Escape closes the drawer (useModalSurface)
        <div
          className={cn(
            "fixed inset-0 z-[150] bg-black/40",
            state.leaving ? "animate-fade-out pointer-events-none" : "animate-fade-in",
          )}
          onClick={close}
        />
      )}
      <div
        ref={panelRef}
        hidden={!visible}
        role="dialog"
        aria-modal="true"
        aria-labelledby={DRAWER_TITLE_ID}
        tabIndex={-1}
        data-testid="drawer"
        className={cn(
          "fixed inset-x-0 bottom-0 z-[150] flex max-h-[85dvh] flex-col rounded-t-2xl bg-surface shadow-xl outline-none short:mx-auto short:max-w-2xl",
          "pb-[env(safe-area-inset-bottom)] native:pb-(--native-dock-space)",
          // Forced colours drop the shadow that is the panel's only edge.
          "forced-colors:border-t forced-colors:border-[color:CanvasText]",
          state.leaving ? "animate-drawer-out pointer-events-none" : "animate-drawer-in",
        )}
      >
        {/* The top is pulled to swipe the drawer down; the X is the control (no handle drawn). */}
        <div
          className="flex shrink-0 touch-none items-center justify-end px-3 pt-2"
          onPointerDown={onPointerDown}
          onPointerMove={onPointerMove}
          onPointerUp={onPointerEnd}
          onPointerCancel={onPointerEnd}
        >
          <CloseButton onClick={close} className="m-0" />
        </div>
        <div
          ref={setDrawerSlot}
          // No scrollbar where the content asks for none (the reaction drawer, Thea 2026-11-24).
          className="min-h-0 flex-1 overflow-y-auto overscroll-contain pb-2 has-[[data-no-scrollbar]]:[scrollbar-width:none] has-[[data-no-scrollbar]]:[&::-webkit-scrollbar]:hidden"
        />
      </div>
    </>
  );
}

/** The slide down's name in `globals.css`. */
const DRAWER_OUT = "drawer-out";

const EMPTY = { shown: null, leaving: false, next: null, slot: null };

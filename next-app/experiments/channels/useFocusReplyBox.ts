"use client";

import { useEffect, type RefObject } from "react";

/** How long to wait for the reply box to mount before giving up. */
const WAIT_MS = 5000;

/**
 * Opening a thread puts the cursor in its reply box, as Slack does: "Svar"
 * means "I want to answer". The box is the detail PostCard's own comment
 * form, which mounts only once the viewer (`GET /me`) is known — so wait for
 * it to appear rather than look once.
 *
 * NOT ON A TOUCH SCREEN: there focus throws the keyboard over the thread the
 * reader came to read (Slack's apps don't focus either).
 *
 * NEVER STEALS: if focus has moved on since the thread opened (the reader
 * clicked into the stream's composer, or tabbed on), the late box leaves it.
 *
 * ONLY A BOX IN VIEW: focus without scrolling must not send what the reader
 * types somewhere they can't see (scrolling to it would skip the post they
 * came to read). The box is docked to the panel's bottom, so this holds in a
 * long thread too; the check stays for a box that is not (yet) in view.
 */
export function useFocusReplyBox(ref: RefObject<HTMLElement | null>, threadId: number | null) {
  useEffect(() => {
    const root = ref.current;
    if (!root || threadId === null || !finePointer()) return;
    const openedFrom = document.activeElement;
    const tryFocus = () => {
      const box = root.querySelector<HTMLElement>('[role="textbox"]');
      if (!box) return false;
      const active = document.activeElement;
      const free = active === openedFrom || active === document.body || active === null;
      if (free && inView(box, root)) {
        // The panel scrolls itself; don't let focus jump a long thread.
        box.focus({ preventScroll: true });
      }
      return true;
    };
    if (tryFocus()) return;
    const observer = new MutationObserver(() => {
      if (tryFocus()) stop();
    });
    const timer = window.setTimeout(() => stop(), WAIT_MS);
    const stop = () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
    observer.observe(root, { childList: true, subtree: true });
    return stop;
  }, [ref, threadId]);
}

/** Whether the box shows in full inside the panel (it is clipped at the panel's edge). */
function inView(box: HTMLElement, root: HTMLElement): boolean {
  const b = box.getBoundingClientRect();
  const r = root.getBoundingClientRect();
  return b.top >= r.top && b.bottom <= r.bottom;
}

function finePointer(): boolean {
  // jsdom has no matchMedia; assume a mouse when we can't tell.
  return (
    typeof window.matchMedia !== "function" ||
    window.matchMedia("(hover: hover) and (pointer: fine)").matches
  );
}

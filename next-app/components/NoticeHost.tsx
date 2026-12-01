"use client";

import Link from "next/link";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { usePathname } from "next/navigation";
import { currentNotice, dismissNotice, holdNotice, releaseNotice, subscribeToNotice } from "@/lib/notice";
import { useT } from "@/lib/i18n/client";
import common from "@/lib/i18n/messages/common";

/**
 * Where `showNotice` draws: a small dark pill at the bottom centre, above the
 * app's dock, fading in over 150 ms, for `NOTICE_MS` — longer while the mouse
 * is on it. The live region is always there (empty
 * when nothing is shown), so a screen reader announces the text when it lands.
 * A border keeps it visible in high contrast mode.
 */
export function NoticeHost() {
  const tc = useT(common);
  const notice = useSyncExternalStore(subscribeToNotice, currentNotice, () => null);
  const pill = useRef<HTMLParagraphElement>(null);

  // A notice that waits for its × (one with a link) does not follow you to the next page.
  const pathname = usePathname();
  useEffect(() => {
    const shown = currentNotice();
    if (shown?.link && shown.path !== pathname) dismissNotice();
  }, [pathname]);

  // It waits while the mouse rests on it, so a slow reader can finish (WCAG
  // 2.2.1). Watched from the document, not by the pill's own pointer
  // events: the pill lets every click and tap through to what lies under it,
  // and a touch moves no mouse. A click lets it go (the person is working
  // under it, not reading it), and so does the mouse leaving the window or
  // the window losing focus, which no move inside the page would tell.
  useEffect(() => {
    if (!notice) return;
    let on = false;
    // After a click under it, it is not held again until the mouse has left it.
    let worked = false;
    const set = (inside: boolean) => {
      if (inside === on) return;
      on = inside;
      if (on) holdNotice();
      else releaseNotice();
    };
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== "mouse" || !pill.current) return;
      const box = pill.current.getBoundingClientRect();
      const inside = e.clientX >= box.left && e.clientX <= box.right && e.clientY >= box.top && e.clientY <= box.bottom;
      if (!inside) worked = false;
      set(inside && !worked);
    };
    const away = () => set(false);
    const clicked = () => {
      worked = true;
      away();
    };
    document.addEventListener("pointermove", onMove, { passive: true });
    document.addEventListener("pointerdown", clicked);
    document.documentElement.addEventListener("mouseleave", away);
    window.addEventListener("blur", away);
    return () => {
      away();
      document.removeEventListener("pointermove", onMove);
      document.removeEventListener("pointerdown", clicked);
      document.documentElement.removeEventListener("mouseleave", away);
      window.removeEventListener("blur", away);
    };
  }, [notice]);

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed inset-x-0 bottom-6 native:bottom-[calc(var(--native-dock-space)+1rem)] z-[200] flex justify-center px-4 pointer-events-none"
    >
      {notice && (
        <p
          key={notice.id}
          ref={pill}
          className={`px-4 py-2.5 rounded-full text-sm font-medium bg-gray-900 text-white dark:bg-gray-100 dark:text-gray-900 shadow-lg animate-ready-in forced-colors:border forced-colors:border-[color:CanvasText]${notice.link ? " pointer-events-auto" : ""}`}
        >
          {notice.text}
          {/* Only a notice with a link takes the pointer: it has something to
              press. It stays until closed (`showNotice`), so it has a ×. */}
          {notice.link && (
            <>
              {" "}
              <Link href={notice.link.href} onClick={dismissNotice} className="underline underline-offset-2">
                {notice.link.label}
              </Link>
              <button
                type="button"
                onClick={dismissNotice}
                aria-label={tc.close}
                title={tc.close}
                className="ml-2 -mr-1 inline-flex size-6 items-center justify-center rounded-full align-middle focus-visible:outline-2 focus-visible:outline-current"
              >
                <svg width="10" height="10" viewBox="0 0 14 14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
                  <path d="M13 1 1 13M1 1l12 12" />
                </svg>
              </button>
            </>
          )}
        </p>
      )}
    </div>
  );
}

"use client";

import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";

/** The query parameter that holds the open thread: `/gruppe-kanal/x?traad=123`. */
export const THREAD_PARAM = "traad";

/**
 * The open thread lives in the URL (OSO-855), so the browser's Back closes it
 * — on a phone the thread is the whole screen, and Back is how people leave
 * it — and a thread can be linked to.
 *
 * Opening a thread from a closed panel PUSHES one history entry; switching to
 * another thread REPLACES it, so Back always closes the panel rather than
 * walking through every thread read. Closing steps back over the entry we
 * pushed; a thread that arrived with the URL (a link, a reload) has no entry
 * of ours behind it, so closing it replaces instead of leaving the page.
 *
 * Whatever had focus when a thread opened (a row's "N svar") gets it back when
 * the thread closes, by its X or by Back — the panel unmounts with focus inside
 * it, which would otherwise drop a keyboard user to the top of the page. Only
 * if focus was lost: someone who moved on elsewhere keeps their place.
 */
export function useThreadParam() {
  const router = useRouter();
  const pathname = usePathname();
  const raw = useSearchParams().get(THREAD_PARAM);
  const id = raw && /^[1-9]\d*$/.test(raw) ? Number(raw) : null;
  const pushed = useRef(false);
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    if (id !== null || !opener.current) return;
    const el = opener.current;
    opener.current = null;
    const lost = !document.activeElement || document.activeElement === document.body;
    if (lost && el.isConnected) el.focus({ preventScroll: true });
  }, [id]);

  const openThread = (postId: number) => {
    if (postId === id) return;
    const href = `${pathname}?${THREAD_PARAM}=${postId}`;
    if (id === null) {
      const active = document.activeElement;
      opener.current = active instanceof HTMLElement && active !== document.body ? active : null;
      pushed.current = true;
      router.push(href, { scroll: false });
    } else {
      router.replace(href, { scroll: false });
    }
  };

  const closeThread = () => {
    if (pushed.current) {
      pushed.current = false;
      router.back();
    } else {
      router.replace(pathname, { scroll: false });
    }
  };

  return { threadId: id, openThread, closeThread };
}

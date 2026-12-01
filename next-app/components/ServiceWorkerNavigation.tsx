"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";

/**
 * The page half of the notification soft-navigation in `public/sw.js`
 * (OSO-741): tapping a push notification for a window that is already open
 * routes the running app instead of reloading the document, which on a phone
 * is the difference between instant and a multi-second blank screen.
 *
 * Mounted in the root layout, and renders nothing — the window that receives
 * the message is whichever one the worker focused, which is not necessarily
 * one showing any particular screen.
 *
 * THE ACK IS THE CONTRACT. The worker treats silence as "this page cannot
 * route itself" and falls back to a full `client.navigate()`, so every path
 * out of this handler that does NOT navigate must also stay silent — hence
 * the origin check ahead of the reply rather than after it. Answering and
 * then declining would strand the reader on the page they were already on.
 *
 * AND THE CACHE IS INVALIDATED FIRST, which the document navigation this
 * replaces got for free by building a new `QueryClient` from nothing. A
 * notification is BY DEFINITION about something that just changed, and
 * `lib/query-client.ts` holds a query fresh for 60 s — so routing in place to
 * a screen the reader had open a moment ago would render it from a cache that
 * predates the very comment or message the notification announced, and leave
 * it that way for the rest of the minute. `refetchOnMount` does not help: it
 * refetches STALE queries, and this one is not.
 */
export function ServiceWorkerNavigation() {
  const router = useRouter();
  const queryClient = useQueryClient();

  useEffect(() => {
    // Captured, not re-read in the cleanup: the container is torn down in an
    // order nothing here controls, and a cleanup that dereferences a
    // `navigator` property again is one that can throw on unmount.
    const worker = navigator.serviceWorker;
    // `typeof`, not `if (!worker)`: Next 16.4.1's minifier takes
    // `navigator.serviceWorker` to be always set and drops a truthiness test,
    // and the app's iOS WebView (WKWebView) has none, so every web page the
    // app opened crashed to "This page couldn't load" (THETA-APP-Y).
    if (typeof worker !== "object") return;

    function onMessage(event: MessageEvent) {
      const data: unknown = event.data;
      if (
        typeof data !== "object" ||
        data === null ||
        (data as { type?: unknown }).type !== "theta:navigate"
      ) {
        return;
      }
      const url = (data as { url?: unknown }).url;
      if (typeof url !== "string") return;

      // A push payload is server-built, but this port turns a message into a
      // navigation — so the one thing it must not accept is somewhere else.
      let target: URL;
      try {
        target = new URL(url, window.location.origin);
      } catch {
        return;
      }
      if (target.origin !== window.location.origin) return;

      event.ports[0]?.postMessage({ ok: true });
      // `refetchType: "none"` MARKS STALE WITHOUT REFETCHING, which is the
      // whole intent: the screen being navigated TO should mount its queries
      // already stale and fetch. The default (`"active"`) instead refetches
      // every query mounted right now — the screen the reader is LEAVING —
      // over the same slow radio this change exists to stop waiting on, only
      // to throw the answers away on the next line.
      void queryClient.invalidateQueries({ refetchType: "none" });
      router.push(target.pathname + target.search + target.hash);
    }

    worker.addEventListener("message", onMessage);
    /**
     * A `ServiceWorkerContainer` queues messages until the page sets
     * `onmessage` or calls this — `addEventListener` alone does not start the
     * flow. Without it a window that is open but still loading never answers
     * the worker's 500 ms ack and silently takes the full-reload fallback,
     * which is exactly the window this whole path is trying to spare.
     */
    worker.startMessages?.();
    return () => worker.removeEventListener("message", onMessage);
  }, [router, queryClient]);

  return null;
}

"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { useFeedback } from "@/components/FeedbackButton";
import { postNative } from "@/lib/nativeBridge";
import { useTitle } from "@/lib/hooks/useTitle";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/feedback";

/**
 * THE FEEDBACK DIALOG AS A PAGE (OSO-817), for app builds from before the
 * app drew its own (OSO-953, mobile/app/feedback.tsx) — they open this: the
 * provider's dialog, open on arrival. When it closes — sent or not — the app
 * is asked to close the screen (`close`); a browser, or an app too old to
 * know `close`, goes to the feed.
 */
export default function FeedbackPage() {
  useTitle(useT(m).title);
  const { openFeedback, feedbackAvailable } = useFeedback();
  const router = useRouter();

  useEffect(() => {
    if (!feedbackAvailable) return;
    // The dialog lives in the layout and outlives this page: closed after the
    // reader has gone Back, it must not send them anywhere.
    let here = true;
    openFeedback(
      () => {
        if (!here) return;
        if (!postNative("close", { type: "close" })) router.replace("/feed");
      },
      // The app's own description of itself (OSO-794, mobile/src/config.ts).
      new URLSearchParams(window.location.search).get("klient"),
    );
    // The app holds its own picture of the dialog until this one is drawn:
    // two frames on, when the dialog opened above has been painted — said at
    // once, the app's picture went before there was a dialog to see.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => postNative("ready", { type: "ready" }));
    });
    return () => {
      here = false;
      cancelAnimationFrame(frame);
    };
  }, [feedbackAvailable, openFeedback, router]);

  // Inside those apps this page is a see-through modal over the reader's
  // screen: the marker makes the page itself see-through
  // there (globals.css), so only the dialog and its backdrop show.
  return <span hidden data-see-through-page />;
}

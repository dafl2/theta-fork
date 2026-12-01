"use client";

import { useEffect, useRef } from "react";
import { useFeedback } from "@/components/FeedbackButton";
import { useCurrentUser } from "@/lib/hooks/useCurrentUser";
import { Button } from "@/components/ui";
import { PRIVACY_CONTACT_EMAIL } from "@/lib/privacy";

/**
 * The two ways to say something does not work, side by side: "Giv feedback"
 * (the dialog the menu opens, not a form of its own) or a mail. Where
 * feedback is hidden (signed out) only the mail is left, and the sentence
 * says only that.
 *
 * `signedIn` is the server's word (the session cookie): until the browser
 * knows who is signed in, a signed-in reader sees the button already, rather
 * than the signed-out sentence first and the button popping in after it.
 */
export function FeedbackDoor({ signedIn }: { signedIn: boolean }) {
  const { openFeedback, feedbackAvailable } = useFeedback();
  const { isPending } = useCurrentUser();
  // A press before the browser knows who is signed in opens the dialog once it does.
  const asked = useRef(false);
  useEffect(() => {
    if (!asked.current) return;
    if (feedbackAvailable) {
      asked.current = false;
      openFeedback();
    } else if (!isPending) {
      // Not signed in after all (a cookie left from an ended session): the press is dropped.
      asked.current = false;
    }
  }, [feedbackAvailable, isPending, openFeedback]);
  const mail = (
    <a href={`mailto:${PRIVACY_CONTACT_EMAIL}`} className="text-primary underline">
      {PRIVACY_CONTACT_EMAIL}
    </a>
  );
  if (!feedbackAvailable && !(signedIn && isPending)) {
    return <p>Oplever du problemer med tilgængeligheden på Theta, vil vi rigtig gerne høre om det. Send os en email på {mail}, så fikser vi det.</p>;
  }
  return (
    <>
      <p>Oplever du problemer med tilgængeligheden på Theta, vil vi rigtig gerne høre om det. Brug feedback-knappen, eller send os en email, så fikser vi det.</p>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <Button type="button" onClick={() => (feedbackAvailable ? openFeedback() : (asked.current = true))}>
          Giv feedback
        </Button>
        {mail}
      </div>
    </>
  );
}

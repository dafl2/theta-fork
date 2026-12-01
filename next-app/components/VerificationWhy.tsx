"use client";

import { useT } from "@/lib/i18n/client";
import explained from "@/lib/i18n/messages/verificationExplained";

/**
 * WHY THETA VERIFIES: the intro and the four reasons, without a heading, so
 * the settings page's box and the welcome page's dialog say it from one place.
 */
export function VerificationWhy() {
  const te = useT(explained);
  const points = [
    [te.why1Title, te.why1Body],
    [te.why2Title, te.why2Body],
    [te.why3Title, te.why3Body],
    [te.why4Title, te.why4Body],
  ];
  return (
    <>
      <p className="text-sm text-muted-foreground">{te.whyIntro}</p>
      <dl className="mt-4 space-y-3">
        {points.map(([title, body]) => (
          <div key={title}>
            <dt className="text-sm font-medium text-foreground">{title}</dt>
            <dd className="text-sm text-muted-foreground">{body}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

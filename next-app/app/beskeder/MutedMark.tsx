"use client";

import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dms";

/**
 * A muted conversation's crossed-out bell beside its name: the inbox's rows
 * and the header dropdown's (OSO-1640). The caller decides "muted" with
 * `isMuted`, so a timed mute that has ended shows none.
 */
export function MutedMark() {
  const t = useT(m);
  return (
    <svg
      width="14"
      height="14"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="text-muted-foreground shrink-0 opacity-40"
      role="img"
      aria-label={t.muted}
    >
      <path d="M13.73 21a2 2 0 0 1-3.46 0" />
      <path d="M18.63 13A17.89 17.89 0 0 1 18 8" />
      <path d="M6.26 6.26A5.86 5.86 0 0 0 6 8c0 7-3 9-3 9h14" />
      <path d="M18 8a6 6 0 0 0-9.33-5" />
      <line x1="1" y1="1" x2="23" y2="23" />
    </svg>
  );
}

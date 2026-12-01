"use client";

import { Badge } from "@/components/ui/Badge";
import { cn } from "@/components/ui/cn";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/eventAttendance";

/**
 * "Efter invitation" (invite-only events, 2026-10-30): beside "Offentlig" on
 * the event page, on the event cards and on the feed's event card. The words
 * carry it — the envelope is decoration, and the tint is not the message, so
 * it reads the same in forced colours and to a screen reader.
 */
export function EventInviteOnlyBadge({ className }: { className?: string }) {
  const t = useT(m);
  return (
    <Badge
      tone="primary"
      className={cn("font-bold uppercase forced-colors:border forced-colors:border-[CanvasText]", className)}
    >
      <svg
        aria-hidden="true"
        width="12"
        height="12"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        <rect x="2" y="4" width="20" height="16" rx="2" />
        <polyline points="22 6 12 13 2 6" />
      </svg>
      {t.inviteOnly}
    </Badge>
  );
}

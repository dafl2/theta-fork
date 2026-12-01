"use client";

import { Badge } from "./ui/Badge";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cBot";

/**
 * The AI-transparency badge (decided, not optional — see the grilling
 * session this feature came out of): a bot account name/avatar alone is
 * easy to miss, especially in a DM, so every post/message it authors
 * carries this too.
 */
export function BotBadge({ className = "" }: { className?: string }) {
  const t = useT(m);
  return (
    <Badge
      tone="primary"
      title={t.badgeTitle}
      className={`px-1.5 text-[0.625rem] leading-none ${className}`}
    >
      {t.badge}
    </Badge>
  );
}

import type { VerificationBadge as Badge } from "@theta/api-client";
import { Badge as Chip } from "@/components/ui/Badge";
import { cn } from "@/components/ui/cn";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/verification";

/**
 * A verified person's badge from an external provider ("Formand · DN
 * Hjørring"), beside their name on a post or comment in a group with a rule
 * over that provider, and on their profile (contracts §6). The text is the
 * provider's; the tooltip says who confirmed it.
 */
export function VerificationBadge({
  badge,
  className,
}: {
  badge: Badge | null | undefined;
  className?: string;
}) {
  const t = useT(m);
  if (!badge) return null;
  return (
    <Chip
      tone="success"
      title={t.badgeTitle(badge.provider.shortName)}
      className={cn("max-w-[14rem] gap-1 px-1.5 text-[0.625rem] leading-none", className)}
    >
      <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.75" aria-hidden="true" className="shrink-0">
        <path d="M20 6 9 17l-5-5" />
      </svg>
      <span className="truncate">{badge.text}</span>
    </Chip>
  );
}

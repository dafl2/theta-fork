"use client";

import Link from "next/link";
import { Button } from "@/components/ui/Button";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";

/**
 * What a channel says when it could not be read (OSO-855). On a phone the
 * channel fills the screen with no sidebar beside it, so a bare message is a
 * dead end: `backLink` gives the way to the list (hidden where the sidebar
 * shows, like the header's), and `onRetry` a second try without a reload.
 * No retry for an answer that will not change ("findes ikke").
 */
export function ChannelLoadError({
  message,
  hint,
  onRetry,
  backLink = false,
}: {
  message: string;
  hint?: string;
  onRetry?: () => void;
  backLink?: boolean;
}) {
  const t = useT(m);
  return (
    <div role="alert" className="flex flex-col items-center gap-3 p-8 text-center text-subtle-foreground">
      <p className="text-foreground">{message}</p>
      {hint && <p className="text-sm">{hint}</p>}
      {onRetry && (
        <Button variant="secondary" size="sm" onClick={onRetry}>
          {t.tryAgain}
        </Button>
      )}
      {backLink && (
        <Link href="/gruppe-kanal" className="lg:hidden text-sm text-primary underline">
          {t.backToGroups}
        </Link>
      )}
    </div>
  );
}

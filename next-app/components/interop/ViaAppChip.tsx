"use client";

import type { ViaApp } from "@theta/api-client";
import { cn } from "@/components/ui/cn";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/connectedApps";
import { AppLogo } from "./AppLogo";

/**
 * "via Vores DN" beside the author's name, on a post a PERSON wrote through a
 * connected app (contracts §4). A post the app wrote as itself has no chip:
 * its byline already is the app (`PostCard`).
 */
export function ViaAppChip({
  viaApp,
  className,
}: {
  viaApp: ViaApp | null | undefined;
  className?: string;
}) {
  const t = useT(m);
  if (!viaApp || viaApp.postedAsApp) return null;
  return (
    <span
      title={t.viaTitle(viaApp.name)}
      className={cn(
        "inline-flex max-w-[12rem] shrink-0 items-center gap-1 rounded-full bg-muted py-0.5 pl-0.5 pr-0.5 text-[0.625rem] sm:pr-1.5 font-medium leading-none text-muted-foreground",
        className,
      )}
    >
      <AppLogo name={viaApp.name} logoUrl={viaApp.logoUrl} size="xs" />
      {/* On a phone the logo alone says it (the title has the words), so the
          author's badge beside it keeps its room. */}
      <span className="sr-only sm:not-sr-only sm:truncate">{t.via(viaApp.name)}</span>
    </span>
  );
}

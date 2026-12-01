"use client";

import { BackLinkPlaceholder } from "./BackLink";
import { Card } from "./ui/Card";
import { Loader } from "./ui/Loading";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/events";

/**
 * THE EVENT PAGE BEFORE ITS EVENT ARRIVES (2026-10-23) — the event page's own
 * loading view, and what its `loading.tsx` and a tapped link
 * (`NavigationPending`) draw the moment the event is tapped: the back link,
 * not ready, and the loader where the event will be.
 */
/** "Begivenheder" is the list, or a group's own Begivenheder tab: back to either. */
export const stepsBackToEvents = (before: string) =>
  before === "/begivenheder" || /^\/grupper\/[^/]+\/begivenheder$/.test(before);

export function EventDetailLoading() {
  const t = useT(m);
  return (
    <div className="space-y-4">
      <BackLinkPlaceholder href="/begivenheder" stepsBackFrom={stepsBackToEvents}>{t.back}</BackLinkPlaceholder>
      <Loader label={t.loadingEvent} />
    </div>
  );
}

/**
 * THE EVENT PAGE'S SHAPE, STILL AND SILENT — the blurred page behind the
 * members-only modal on a private event (`EventMembersOnly`), whose details
 * this reader may not be sent. Nothing is loading there, so nothing moves and
 * nothing is announced.
 */
export function EventDetailStandIn() {
  // Blurred, `bg-muted` all but vanishes on a light card: the shapes are
  // darker greys in light mode, so the page still reads as a page.
  const fill = "bg-gray-400 dark:bg-muted";
  const line = (size: string, width: string, extra = "") => (
    <div className={`${size} h-[1lh] flex items-center ${extra}`}><div className={`h-3 ${width} rounded ${fill}`} /></div>
  );
  const t = useT(m);
  return (
    <div className="space-y-4">
      <BackLinkPlaceholder href="/begivenheder" stepsBackFrom={stepsBackToEvents}>{t.back}</BackLinkPlaceholder>
      <Card aria-hidden className="overflow-hidden border-gray-300 dark:border-border">
        <div className="h-72 sm:h-96 bg-gray-300 dark:bg-muted" />
        <div className="p-4 sm:p-6">
          {line("text-sm", "w-1/3")}
          <div className="text-2xl sm:text-3xl h-[1lh] flex items-center mt-1"><div className={`h-6 w-2/3 rounded ${fill}`} /></div>
          {line("text-sm", "w-1/2", "mt-3")}
          {line("text-sm", "w-2/5", "mt-2")}
          <div className="flex items-center gap-2 mt-4">
            <div className={`w-8 h-8 rounded-full ${fill}`} />
            <div>
              {line("text-xs", "w-16")}
              {line("text-sm", "w-28")}
            </div>
          </div>
          <div className="flex items-center gap-4 mt-5 pt-4 border-t border-border">
            <div className={`h-9 w-28 rounded-lg ${fill}`} />
            <div className={`h-9 w-32 rounded-lg ${fill}`} />
          </div>
        </div>
      </Card>
    </div>
  );
}

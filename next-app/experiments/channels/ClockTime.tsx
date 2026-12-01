"use client";

import { useHydrated } from "@/lib/hooks/useHydrated";
import { useLocale } from "@/lib/i18n/client";
import { clockTime, fullStamp } from "./dayLabel";

/**
 * A channel row's timestamp: the clock time, with the full date on hover. The
 * day divider above already says which day, so a relative "4t" would repeat
 * it less precisely.
 *
 * Time-zone dependent, so the server's HTML may differ from the browser's —
 * the same fix as `TimeAgo`: suppress the hydrating mismatch and re-render once
 * after it, so the browser's value is the one that stays.
 */
export function ClockTime({ date }: { date: string }) {
  useHydrated();
  const locale = useLocale();
  return (
    <time
      dateTime={date}
      title={fullStamp(date, locale)}
      className="text-xs text-subtle-foreground"
      suppressHydrationWarning
    >
      {clockTime(date, locale)}
    </time>
  );
}

/**
 * WHICH TIP TODAY (OSO-1428), for the "Tips" chip beside the feed
 * (`components/FeedAside.tsx`). The tips themselves are in
 * `lib/i18n/messages/tips.ts`.
 *
 * The same for everybody on the same Danish day, the next one tomorrow:
 * counted from the day in Copenhagen, so the tip changes at midnight here and
 * not at midnight UTC.
 */
export function tipOfTheDay(count: number, now: Date = new Date()): number {
  // From the parts, not the formatted string: a browser's ICU may print
  // en-CA as M/D/YYYY, and Date.parse of that is NaN.
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Europe/Copenhagen",
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(now);
  const part = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  const days = Math.floor(Date.UTC(part("year"), part("month") - 1, part("day")) / 86_400_000);
  if (!Number.isFinite(days)) return 0;
  return ((days % count) + count) % count;
}

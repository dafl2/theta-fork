"use client";

import { useHydrated } from "@/lib/hooks/useHydrated";
import { formatDate } from "@/lib/dates";
import { useLocale, useT } from "@/lib/i18n/client";
import type { Locale } from "@/lib/i18n/core";
import m from "@/lib/i18n/messages/cTime";

function formatTimeAgo(date: string, t: (typeof m)["da"], locale: Locale): string {
  const now = Date.now();
  const diff = (now - new Date(date).getTime()) / 1000;

  if (diff < 60) return t.now;
  if (diff < 3600) return t.minutes(Math.floor(diff / 60));
  if (diff < 86400) return t.hours(Math.floor(diff / 3600));
  if (diff < 604800) return t.days(Math.floor(diff / 86400));
  // Past two weeks the date itself says more than "5u" (OSO-857).
  if (diff < 2 * 604800) return t.weeks(1);
  return formatDate(date, locale, now);
}

/**
 * `Date.now()` IS NOT THE SAME NUMBER TWICE, AND IT TAKES BOTH LINES TO FIX.
 *
 * This became reachable on the server when the post's own page started seeding
 * react-query with a server-fetched post (OSO-673), so `PostCard` — and this —
 * render into the HTML instead of behind a skeleton. The buckets are coarse
 * enough that most renders agree, but a post written 59 s ago is "nu" in the
 * server's HTML and "1m" by the time the browser hydrates.
 *
 * `suppressHydrationWarning` alone is NOT enough, and the first version of this
 * comment claimed otherwise. The attribute does not merely silence the warning:
 * React also stops patching the mismatched text, so the SERVER's string is what
 * stays in the DOM. Nothing re-renders it afterwards either — the post's 1 Hz
 * poll answers `unchanged` and `useIfChanged.resolve` hands back the SAME
 * object reference, so react-query publishes nothing. A post that was 59 s old
 * at render time would read "nu" for the life of the page.
 *
 * So the attribute covers the hydrating render, and the subscription below
 * forces exactly one re-render after it. `formatTimeAgo` is called in the
 * render body, so that second render recomputes the bucket against the
 * browser's clock — which is what actually makes the client value the one that
 * survives.
 *
 * The absolute date past two weeks (OSO-857) is written in Theta's zone, not
 * the machine's, so the server and the browser agree on the day as well.
 */
export function TimeAgo({ date }: { date: string }) {
  // SUBSCRIBING IS THE POINT, not the value: the snapshot flips false -> true
  // immediately after hydration, and that is the re-render. Nothing reads the
  // result because nothing needs to.
  useHydrated();
  const t = useT(m);
  const locale = useLocale();

  return (
    <time
      dateTime={date}
      className="text-xs text-subtle-foreground whitespace-nowrap"
      suppressHydrationWarning
    >
      {formatTimeAgo(date, t, locale)}
    </time>
  );
}

/**
 * "redigeret" — the marker that says the text has changed since it was posted
 * (OSO-592). It sits beside `TimeAgo` and is styled like it on purpose: the
 * timestamp says when it was posted, this says that is no longer the whole
 * story.
 *
 * IT TAKES THE NULL ITSELF rather than making each call site guard it:
 * `editedAt` is null until the first edit, and "there was no edit" is this
 * component's own question, not the card's. No separator of its own — the
 * row's flex `gap` does that, the way `HiddenChip` beside it relies on — and
 * no formatted absolute time in a `title`: this renders on the server too,
 * where a locale-formatted date is a hydration mismatch waiting to happen.
 */
export function EditedLabel({ at }: { at: string | null }) {
  const t = useT(m);
  if (!at) return null;
  return (
    <time dateTime={at} className="text-xs italic text-subtle-foreground">
      {t.edited}
    </time>
  );
}

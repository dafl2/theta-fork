/**
 * DANISH DATES, IN ONE PLACE
 *
 * These four lived in `app/begivenheder/[id]/page.tsx`, and the calendar had
 * its own copy of the month list (capitalised) and of the time formatter
 * (inline). Two copies of "how Theta writes a date" is how two surfaces drift
 * a day apart at a month boundary.
 *
 * NO `"use client"`: the event route's `generateMetadata` runs on the server
 * and writes the same date into the link preview, so this module has to be
 * importable from both sides. It touches nothing but `Date` and `Intl`.
 *
 * THE MONTH NAMES ARE LOWERCASE, because that is Danish orthography inside a
 * sentence ("fredag d. 12. september"). A heading that wants "September 2026"
 * capitalises it with CSS (`capitalize`) rather than keeping a second array.
 *
 * THE ZONE IS THE READER'S, EXCEPT WHERE THERE IS NO READER. Both formatters
 * default to the local zone — right in a browser, where the person looking at
 * the page is the one the time is for. On the server there is nobody to ask
 * and the machine is very likely on UTC, which would put a 00:30 event on the
 * previous day in a link preview, so the server passes `THETA_TIME_ZONE`
 * explicitly. That is the whole reason these take a zone at all.
 *
 * AND "EXCEPT WHERE THERE IS NO READER" NOW INCLUDES ANYTHING THAT RENDERS ON
 * BOTH SIDES. A component that is server-rendered AND hydrated formats the
 * same instant twice, once with the machine's zone and once with the reader's,
 * and React treats the difference as a text mismatch — so the first paint
 * shows a time two hours out and then silently corrects itself. Any such
 * caller must pass the zone explicitly, which makes the string a fact about
 * Theta rather than about whoever is rendering it. `PollDisplay` is the first
 * one (OSO-673 put `PostCard` on the server); `TimeAgo`'s relative buckets
 * are the deliberate exception, because they are coarse and approximate — its
 * absolute date (`formatDate`) is not.
 */

import { INTL_TAG, type Locale } from "./i18n/core";
import fmt from "./i18n/messages/format";

/**
 * Theta's zone. Used wherever the string must not depend on who is rendering
 * it — either because there is no reader (a link preview built on the server)
 * or because there are two (a component that renders on both sides).
 *
 * It was `EVENT_TIME_ZONE` while the event page was the only caller.
 */
export const THETA_TIME_ZONE = "Europe/Copenhagen";

/** The month's name in `locale`, 1-based. Danish is lowercase. */
export function monthName(month: number, locale: Locale): string {
  return fmt[locale].month(month);
}

/** The calendar date this instant falls on, in `timeZone` (local if absent). */
export function zonedDate(iso: string, timeZone?: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(new Date(iso));
  const at = (type: string) => Number(parts.find((p) => p.type === type)!.value);

  const year = at("year");
  const month = at("month");
  const day = at("day");
  // The weekday OF THAT CALENDAR DATE, which is what "fredag" means here —
  // re-derived from the zoned y/m/d rather than read off the instant, since
  // the instant's own weekday is a fact about the machine's zone.
  const weekday = new Date(Date.UTC(year, month - 1, day)).getUTCDay();
  return { year, month, day, weekday };
}

/** "fredag d. 12. september 2026" — the date line on an event. */
export function formatFullDate(iso: string, locale: Locale, timeZone?: string): string {
  const { year, month, day, weekday } = zonedDate(iso, timeZone);
  const t = fmt[locale];
  return t.fullDate(t.weekday(weekday), day, t.month(month), year);
}

/**
 * "august 2026" — the month something was created, for a metadata line that
 * wants an age rather than a date. Greenlandic answers in the locative
 * ("aggustimi 2026-mi"), because every caller sets it inside a sentence.
 *
 * The zone is Theta's and is NOT the caller's choice: `GroupInfoSidebar` is
 * server-rendered from the group layout's seed and hydrated again in the
 * browser, so a local-zone formatting would put a 22:30 UTC creation in
 * August on the server and September in the reader — a React text mismatch
 * plus a wrong month on the first paint. See this file's header.
 */
export function formatMonthYear(iso: string, locale: Locale): string {
  const { year, month } = zonedDate(iso, THETA_TIME_ZONE);
  return fmt[locale].monthYear(month, year);
}

/**
 * "12. september kl. 17.00" — day, month and clock on ONE line, for a place
 * that has room for a date but not for `formatFullDate`'s weekday and year: a
 * link-preview eyebrow, a search result's meta line.
 *
 * It returns `""` rather than throwing on a value `Intl` will not take, because
 * every caller is a subtitle beside a title that is still worth rendering.
 */
export function formatShortDateTime(iso: string, locale: Locale, timeZone?: string): string {
  try {
    return new Intl.DateTimeFormat(INTL_TAG[locale], {
      day: "numeric",
      month: "long",
      hour: "2-digit",
      minute: "2-digit",
      timeZone,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

/**
 * "28. maj", or "28. maj 2025" when it is not this year — `TimeAgo`'s answer
 * once something is too old for "3u" to mean anything (OSO-857). Theta's zone,
 * because `TimeAgo` renders on both sides; see this file's header. `""` for
 * a value `Intl` will not take, like `formatShortDateTime`.
 */
export function formatDate(iso: string, locale: Locale, now = Date.now()): string {
  try {
    const year = zonedDate(iso, THETA_TIME_ZONE).year;
    const thisYear = zonedDate(new Date(now).toISOString(), THETA_TIME_ZONE).year;
    return new Intl.DateTimeFormat(INTL_TAG[locale], {
      day: "numeric",
      month: "long",
      ...(year !== thisYear && { year: "numeric" }),
      timeZone: THETA_TIME_ZONE,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

/** "20. nov." (and the year when it is not this one): a day in few letters, as beside a message. */
export function formatShortDate(iso: string, locale: Locale, now = Date.now()): string {
  try {
    const year = zonedDate(iso, THETA_TIME_ZONE).year;
    const thisYear = zonedDate(new Date(now).toISOString(), THETA_TIME_ZONE).year;
    return new Intl.DateTimeFormat(INTL_TAG[locale], {
      day: "numeric",
      month: "short",
      ...(year !== thisYear && { year: "numeric" }),
      timeZone: THETA_TIME_ZONE,
    }).format(new Date(iso));
  } catch {
    return "";
  }
}

/**
 * "tirs. 10. okt. · 20.20", or "tirs. 12. jan. 2027 · 09.30" when it is not
 * this year (OSO-1490) — a date line for a row too narrow for
 * `formatShortDateTime`'s full month: an event in the side menu. Theta's
 * zone, as `eventWhen` on the cards: an event happens where it happens.
 */
export function formatCompactDateTime(iso: string, locale: Locale, now = Date.now()): string {
  try {
    const year = zonedDate(iso, THETA_TIME_ZONE).year;
    const thisYear = zonedDate(new Date(now).toISOString(), THETA_TIME_ZONE).year;
    const date = new Intl.DateTimeFormat(INTL_TAG[locale], {
      weekday: "short",
      day: "numeric",
      month: "short",
      ...(year !== thisYear && { year: "numeric" }),
      timeZone: THETA_TIME_ZONE,
    }).format(new Date(iso));
    return `${date} · ${formatTime(iso, locale, THETA_TIME_ZONE)}`;
  } catch {
    return "";
  }
}

/**
 * An event's times: "fredag d. 3. oktober 2026 kl. 17:00 – 19:00", a
 * different end day written out in full. The web's cards and sidebar and the
 * app's event screens all say it this way (OSO-1281: the web's own range had
 * no year, so an event next November read as this one). Theta's zone: the
 * cards render on both sides, and an event happens where it happens.
 */
export function eventWhen(startsAt: string, endsAt: string | null, locale: Locale = "da"): string {
  const t = fmt[locale];
  const day = (iso: string) => formatFullDate(iso, locale, THETA_TIME_ZONE);
  const time = (iso: string) => formatTime(iso, locale, THETA_TIME_ZONE);
  const start = t.dateAtTime(day(startsAt), time(startsAt));
  if (!endsAt) return start;
  return day(endsAt) === day(startsAt) ? `${start} – ${time(endsAt)}` : `${start} – ${t.dateAtTime(day(endsAt), time(endsAt))}`;
}

/** "17.00" — the Danish 24-hour clock. */
export function formatTime(iso: string, locale: Locale, timeZone?: string): string {
  return new Date(iso).toLocaleTimeString(INTL_TAG[locale], {
    hour: "2-digit",
    minute: "2-digit",
    timeZone,
  });
}

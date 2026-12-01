import type { SeriesRepeat } from "../../lib/series-repeat.ts";
import { currentLocale, INTL_TAG, t } from "../../lib/i18n.ts";
import notificationMessages from "../../messages/notifications.ts";

/**
 * EVENT SERIES (OSO-1283): which dates "Gentag … indtil …" makes, in
 * Europe/Copenhagen wall-clock time, so 17:00 stays 17:00 across a DST switch.
 *
 * Every date is a whole number of local calendar days after the first, and
 * `shiftDays` moves an instant by that many days keeping its local time. The
 * same move carries an "Alle kommende" edit of the time onto each later date.
 */

const ZONE = "Europe/Copenhagen";
const DAY = 86_400_000;
/** Decision (Niels, 11 Nov 2026): at most a year ahead, 52 events. */
export const MAX_SERIES_EVENTS = 52;
export const MAX_SERIES_DAYS = 366;

const fmt = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** The Copenhagen wall-clock reading of `at`, as milliseconds on a UTC clock. */
function wall(at: Date): number {
  const p = Object.fromEntries(fmt.formatToParts(at).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour!, p.minute!, p.second!) + at.getUTCMilliseconds();
}

/** The local calendar day `at` falls on, as days since 1970-01-01. */
export function localDay(at: Date): number {
  return Math.floor(wall(at) / DAY);
}

/** `at` moved by `days` local calendar days, at the same Copenhagen wall-clock time. */
export function shiftDays(at: Date, days: number): Date {
  const target = wall(at) + days * DAY;
  // The zone's offset at the answer, found by asking twice (it moves at most once a night).
  let t = target - (wall(at) - at.getTime());
  t = target - (wall(new Date(t)) - t);
  return new Date(t);
}

/**
 * The day offsets (from `start`'s local date) of every date in the series up
 * to and including the local date `until` (YYYY-MM-DD), at most 52. Monthly is
 * the same weekday position (the 2nd Tuesday); a month without it (no 5th
 * Tuesday) is skipped.
 */
export function seriesOffsets(start: Date, repeat: SeriesRepeat, until: string): number[] {
  const first = localDay(start);
  const last = Math.floor(Date.parse(`${until}T00:00:00Z`) / DAY);
  const out: number[] = [];
  if (repeat !== "monthly") {
    const step = { weekly: 7, biweekly: 14, triweekly: 21 }[repeat];
    for (let d = 0; first + d <= last && out.length < MAX_SERIES_EVENTS; d += step) out.push(d);
    return out;
  }
  const s = new Date(first * DAY);
  const weekday = s.getUTCDay();
  const nth = Math.ceil(s.getUTCDate() / 7);
  for (let i = 0; out.length < MAX_SERIES_EVENTS; i++) {
    const monthStart = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + i, 1));
    if (monthStart.getTime() / DAY > last) break;
    const date = 1 + ((weekday - monthStart.getUTCDay() + 7) % 7) + (nth - 1) * 7;
    const day = new Date(Date.UTC(monthStart.getUTCFullYear(), monthStart.getUTCMonth(), date));
    if (day.getUTCMonth() !== monthStart.getUTCMonth()) continue;
    const d = day.getTime() / DAY;
    if (d > last) break;
    out.push(d - first);
  }
  return out;
}

/** "5. december" in the current locale, Danish time, with the year when it is not this one: where a cancelled series stops. */
export function seriesDay(at: Date, now = new Date()): string {
  const year = at.toLocaleDateString("en", { year: "numeric", timeZone: ZONE }) !== now.toLocaleDateString("en", { year: "numeric", timeZone: ZONE });
  return at.toLocaleDateString(INTL_TAG[currentLocale()], { day: "numeric", month: "long", ...(year && { year: "numeric" }), timeZone: ZONE });
}

/** "hver tirsdag kl. 17.00" in the current locale: the series' announcement. */
export function seriesWhen(start: Date, repeat: SeriesRepeat): string {
  const tag = INTL_TAG[currentLocale()];
  const weekday = start.toLocaleDateString(tag, { weekday: "long", timeZone: ZONE });
  const time = start.toLocaleTimeString(tag, { hour: "2-digit", minute: "2-digit", timeZone: ZONE });
  const nth = Math.ceil(new Date(localDay(start) * DAY).getUTCDate() / 7);
  return t(notificationMessages).seriesWhen(repeat, weekday, nth, time);
}

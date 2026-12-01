/**
 * The event composer's date fields, as the strings those inputs hold: a
 * `datetime-local` ("2026-10-10T18:00", local time) and a `time` ("21:30").
 *
 * THE END IS A TIME ON THE START'S DAY, by default (OSO-996: "Inputting the
 * same date twice is tiresome"). Moving the start's date moves a same-day end
 * with it because the end has no date of its own — there is no rule that
 * shifts one value after another, which is what every earlier attempt was and
 * what every one of them got wrong against half-typed values. An event over
 * midnight or several days says so ("Slutter en anden dag") and gets a full
 * `datetime-local` end.
 */

export function toLocalDatetime(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  // A draft can arrive from a URL somebody typed, so an unparseable date is
  // reachable here even though the tool that writes these validates first.
  // Empty is the honest seed for "no date"; "NaN-NaN-NaN" is not.
  if (Number.isNaN(d.getTime())) return "";
  const pad = (n: number) => String(n).padStart(2, "0");
  // Four digits: "202-…" is not a value the input takes.
  return `${String(d.getFullYear()).padStart(4, "0")}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

/** Milliseconds, or `null` for empty or a value `Date` cannot read (OSO-795). */
function parse(value: string): number | null {
  if (!value) return null;
  const ms = new Date(value).getTime();
  return Number.isNaN(ms) ? null : ms;
}

/** The end fields: a time on the start's day, or (`otherDay`) a full end. */
export interface EndFields {
  endOtherDay: boolean;
  endTime: string;
  endsAt: string;
}

/**
 * The end as one `datetime-local` value, `""` for no end. A same-day end
 * without a start to stand on is no end yet.
 */
export function composeEnd(start: string, end: EndFields): string {
  if (end.endOtherDay) return end.endsAt;
  if (!end.endTime || !start) return "";
  return `${start.slice(0, 10)}T${end.endTime}`;
}

/**
 * A stored end split back into the fields: an end on the start's calendar day
 * opens as a time, any other as a full end. `endsAt` holds only an other-day
 * end — the composer keeps it through a switch to "Samme dag", so the way
 * back returns it.
 */
export function splitEnd(start: string, end: string): EndFields {
  if (!end) return { endOtherDay: false, endTime: "", endsAt: "" };
  const sameDay = !!start && start.slice(0, 10) === end.slice(0, 10);
  return { endOtherDay: !sameDay, endTime: end.slice(11, 16), endsAt: sameDay ? "" : end };
}

/**
 * Both readable, and the end before the start. An end AT the start is
 * allowed: zero-length events exist and must stay editable.
 */
export function endBeforeStart(start: string, end: string): boolean {
  const startMs = parse(start);
  const endMs = parse(end);
  return startMs !== null && endMs !== null && endMs < startMs;
}

/**
 * A start that has already passed — the event would file itself under
 * "Tidligere". Read at render time on purpose: the warning is about now.
 */
export function startsInPast(start: string, now: number = Date.now()): boolean {
  const ms = parse(start);
  return ms !== null && ms < now;
}

/** OSO-1283: the server's cap on a series' dates (`MAX_SERIES_EVENTS`, backend/src/modules/events/series.ts). */
export const MAX_SERIES_DATES = 52;

/** "2026-11-03" to "2027-11-03": the latest "Indtil" a series may have. */
export const yearAfter = (day: string) => `${Number(day.slice(0, 4)) + 1}${day.slice(4)}`;

const DAY = 86_400_000;
const dayNumber = (day: string) => Date.parse(`${day}T00:00:00Z`) / DAY;

/**
 * How many dates "Gentag … Indtil" makes from the start's day to `until`
 * (both "YYYY-MM-DD"), before the server's cap: the server's `seriesOffsets`,
 * on calendar dates. Monthly is the same weekday position, a month without it
 * skipped.
 */
export function seriesDateCount(
  start: string,
  repeat: "weekly" | "biweekly" | "triweekly" | "monthly",
  until: string,
): number {
  const first = dayNumber(start);
  const last = dayNumber(until);
  if (!(last >= first)) return 0;
  if (repeat !== "monthly") return Math.floor((last - first) / { weekly: 7, biweekly: 14, triweekly: 21 }[repeat]) + 1;
  const s = new Date(first * DAY);
  const nth = Math.ceil(s.getUTCDate() / 7);
  let count = 0;
  for (let i = 0; ; i++) {
    const month = new Date(Date.UTC(s.getUTCFullYear(), s.getUTCMonth() + i, 1));
    if (month.getTime() / DAY > last) return count;
    const date = 1 + ((s.getUTCDay() - month.getUTCDay() + 7) % 7) + (nth - 1) * 7;
    const day = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), date));
    if (day.getUTCMonth() === month.getUTCMonth() && day.getTime() / DAY <= last) count++;
  }
}

/**
 * What is wrong with a series' "Indtil", as the server refuses it: `range` is
 * not after the start's day or more than a year after it, `oneDate` leaves the
 * series a single date. Null when it is fine.
 */
export function repeatUntilProblem(
  startsAt: string,
  repeat: "weekly" | "biweekly" | "triweekly" | "monthly",
  until: string,
): "range" | "oneDate" | null {
  const day = startsAt.slice(0, 10);
  if (!(until > day && until <= yearAfter(day))) return "range";
  return seriesDateCount(day, repeat, until) < 2 ? "oneDate" : null;
}

import { INTL_TAG, type Locale } from "@/lib/i18n/core";

/** The day divider's date pill — also drawn on the "Nye" line when that line starts a day. */
export const DAY_PILL = "relative rounded-full border border-border bg-surface px-3 py-0.5 text-xs font-semibold text-foreground";

/** Whether two instants fall on the same calendar day, in the reader's time zone. */
export function sameDay(a: string, b: string): boolean {
  return new Date(a).toDateString() === new Date(b).toDateString();
}

/**
 * The day divider's text, as Slack writes it: "I dag", "I går", otherwise
 * "Torsdag 28. maj" — with the year only when it is not this one.
 */
export function dayLabel(
  iso: string,
  locale: Locale,
  words: { today: string; yesterday: string },
  now = new Date(),
): string {
  const date = new Date(iso);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === now.toDateString()) return words.today;
  if (date.toDateString() === yesterday.toDateString()) return words.yesterday;
  const text = new Intl.DateTimeFormat(INTL_TAG[locale], {
    weekday: "long",
    day: "numeric",
    month: "long",
    ...(date.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  }).format(date);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A row's time under its day divider, as Slack shows it: the clock alone ("14.05"). */
export function clockTime(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(INTL_TAG[locale], { hour: "2-digit", minute: "2-digit" }).format(new Date(iso));
}

/** The whole instant, for the row time's hover: "mandag den 31. august 2026 kl. 14.05". */
export function fullStamp(iso: string, locale: Locale): string {
  return new Intl.DateTimeFormat(INTL_TAG[locale], { dateStyle: "full", timeStyle: "short" }).format(new Date(iso));
}

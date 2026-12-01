/**
 * ONE EVENT, AS A CALENDAR FILE (RFC 5545)
 *
 * "Invite somebody to an event" turned out to mean two things: send them the
 * link (OSO-394, `ShareButton`) and get it into a calendar (OSO-461, here).
 *
 * NO `"use client"`, and no DOM: this builds a string. The download is the
 * caller's business, which is what lets the format be tested without a
 * browser — and the escaping below is the entire reason it deserves a test.
 *
 * WHY THIS IS NOT THREE `join("\n")` CALLS
 * RFC 5545 is picky in three ways that a naive builder gets wrong, and each
 * one produces a file that imports as garbage rather than failing loudly:
 *
 *   - LINES END IN CRLF. Not "\n". Some parsers tolerate it; Outlook is the
 *     famous one that does not.
 *   - LINES ARE FOLDED AT 75 OCTETS, continued with CRLF + one space. A long
 *     description is not an edge case — it is the normal case — and an
 *     unfolded 400-character DESCRIPTION is the single most common way a
 *     hand-rolled .ics gets rejected.
 *   - `\` `;` `,` AND NEWLINES ARE ESCAPED inside a text value. A location of
 *     "Nørrebrogade 1, 2200 København" silently becomes two values without
 *     it, because `,` separates them.
 *
 * TIMES ARE UTC, ON PURPOSE
 * `startsAt` is an instant, and a UTC `DTSTART` needs no `VTIMEZONE` block —
 * the reader's calendar converts to wherever the reader is, which is the right
 * answer for a person who added the event while travelling. Emitting local
 * times instead would mean shipping a VTIMEZONE with DST rules, to say
 * something the instant already said.
 */

import type { Locale } from "./i18n/core";
import m from "./i18n/messages/lib";

/** RFC 5545 §3.1: content lines are wrapped at 75 octets. */
const OCTET_LIMIT = 75;

/**
 * An event with no end time gets an hour.
 *
 * The alternative reading of RFC 5545 — omit `DTEND` and let the duration be
 * zero — is technically correct and useless: the event lands in a calendar as
 * a point with no extent, which is not what "we start at 17.00" means to the
 * person adding it. The event page makes the same call in the other direction
 * by simply not showing an end time it does not have.
 */
const DEFAULT_DURATION_MS = 60 * 60 * 1000;

/** RFC 5545 §3.3.11 — the four characters that mean something else raw. */
function escapeText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,")
    .replace(/\r\n|\r|\n/g, "\\n");
}

/** `20260912T150000Z` — a UTC date-time, RFC 5545 §3.3.5. */
function toIcsUtc(date: Date): string {
  return `${date.toISOString().replace(/[-:]/g, "").split(".")[0]}Z`;
}

/**
 * Fold one content line to 75 octets, continuing with CRLF + space.
 *
 * COUNTED IN OCTETS, NOT CHARACTERS, which is why this walks code points and
 * measures their UTF-8 length rather than slicing the string: "København" is
 * nine characters and ten bytes, and a 75-CHARACTER slice can both overrun the
 * limit and — if it split a surrogate pair — emit a lone half of an emoji.
 */
function foldLine(line: string): string {
  const encoder = new TextEncoder();
  const out: string[] = [];
  let current = "";
  let octets = 0;

  for (const char of line) {
    const size = encoder.encode(char).length;
    // The continuation space costs an octet on every line after the first.
    const limit = out.length === 0 ? OCTET_LIMIT : OCTET_LIMIT - 1;
    if (octets + size > limit) {
      out.push(current);
      current = "";
      octets = 0;
    }
    current += char;
    octets += size;
  }
  out.push(current);

  return out.join("\r\n ");
}

export interface IcsEvent {
  id: number | string;
  title: string;
  description?: string | null;
  location?: string | null;
  startsAt: string;
  endsAt?: string | null;
  /** Absolute URL of the event page, carried as `URL` and in the description. */
  url: string;
}

/**
 * The times, description and location a calendar entry gets. The .ics below
 * and the app's "new event" screen (Android OSO-1045, iOS OSO-1234) both read
 * them here, so they never disagree.
 */
export function calendarFields(event: IcsEvent, locale: Locale) {
  const start = new Date(event.startsAt);
  const end = event.endsAt
    ? new Date(event.endsAt)
    : new Date(start.getTime() + DEFAULT_DURATION_MS);

  const description = [event.description?.trim(), m[locale].icsSeeEvent(event.url)]
    .filter((part): part is string => Boolean(part))
    .join("\n\n");

  return { start, end, description, location: event.location?.trim() || undefined };
}

/**
 * The .ics text for a single event.
 *
 * `UID` IS STABLE ACROSS DOWNLOADS — `event-{id}@theta.dk` — so a reader who
 * downloads the file twice, or downloads it again after the time changed,
 * UPDATES the entry in their calendar instead of acquiring a second copy of
 * the same evening. A random UID per download is the other common bug.
 */
export function buildEventIcs(event: IcsEvent, locale: Locale): string {
  const { start, end, description, location } = calendarFields(event, locale);

  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Theta//Begivenheder//DA",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    "BEGIN:VEVENT",
    `UID:event-${event.id}@theta.dk`,
    `DTSTAMP:${toIcsUtc(new Date())}`,
    `DTSTART:${toIcsUtc(start)}`,
    `DTEND:${toIcsUtc(end)}`,
    `SUMMARY:${escapeText(event.title)}`,
    `DESCRIPTION:${escapeText(description)}`,
    ...(location ? [`LOCATION:${escapeText(location)}`] : []),
    `URL:${escapeText(event.url)}`,
    "END:VEVENT",
    "END:VCALENDAR",
  ];

  // The trailing CRLF is required: a content line is terminated, not separated.
  return `${lines.map(foldLine).join("\r\n")}\r\n`;
}

/**
 * A filename the reader will recognise in their downloads folder.
 *
 * Danish letters are transliterated rather than stripped, so "Fællesspisning"
 * is `faellesspisning.ics` and not `f-llesspisning.ics`.
 */
export function icsFilename(title: string, locale: Locale): string {
  const slug = title
    .toLowerCase()
    .replace(/æ/g, "ae")
    .replace(/ø/g, "oe")
    .replace(/å/g, "aa")
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);

  return `${slug || m[locale].icsFallbackName}.ics`;
}

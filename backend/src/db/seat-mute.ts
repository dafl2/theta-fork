import { sql, type SQL } from "drizzle-orm";
import { conversationParticipants } from "./schema/index.ts";

/**
 * THE SEAT'S MUTE IN FORCE NOW (OSO-1640). `muted` alone is no longer the
 * answer: a mute set "for 8 hours" keeps `muted = true` after the eight hours,
 * and stops counting by being read through this. No job flips it back, and
 * nobody is told. Every reader of a seat's mute asks this, or spells it out
 * where the seat is aliased (`unreadSeats`, and `app_post_card_push_audience`
 * in drizzle/0164).
 */
export function mutedNow(): SQL<boolean> {
  const cp = conversationParticipants;
  return sql<boolean>`(${cp.muted} AND (${cp.mutedUntil} IS NULL OR ${cp.mutedUntil} > now()))`;
}

/** When a timed mute in force ends; `null` unmuted or muted until turned back on. */
export function mutedUntilNow(): SQL<Date | null> {
  const cp = conversationParticipants;
  return sql<Date | null>`CASE WHEN ${cp.muted} AND ${cp.mutedUntil} > now() THEN ${cp.mutedUntil} END`.mapWith(
    cp.mutedUntil,
  );
}

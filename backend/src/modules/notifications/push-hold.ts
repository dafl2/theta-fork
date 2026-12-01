import { EVENT_TYPE_IDS, PUSH_GROUPED_TYPE_IDS } from "./types.ts";

/**
 * WHICH PUSHES WAIT FOR EACH OTHER — OSO-1271 §3
 *
 * A signup push goes at once, and the next one with the same HOLD KEY within
 * the hour is held for one summary push (`runPushJob`, `runPushSummaryJob` in
 * jobs.ts). The key is what "the same news" means: every invite signup for one
 * member, or one event's signups for one organiser. Two rows with one key
 * share the hour; two keys never hold each other back.
 */
export type HoldKey = { userId: number; notificationType: number; eventId: number | null };

/**
 * What a row is held with, whoever it is for, or `null` for a push that is
 * never held: a type outside `PUSH_GROUPED_TYPE_IDS`, or an event row that does
 * not say which event (it would otherwise share an hour with every other
 * event's signups). The push payload's `tag` needs only this much.
 */
export function holdScopeOf(row: {
  notificationType: number;
  data: Record<string, unknown>;
}): Omit<HoldKey, "userId"> | null {
  if (!PUSH_GROUPED_TYPE_IDS.has(row.notificationType)) return null;
  const notificationType = row.notificationType;
  if (!EVENT_TYPE_IDS.has(notificationType)) return { notificationType, eventId: null };
  const eventId = row.data["event_id"];
  return typeof eventId === "number" && Number.isSafeInteger(eventId)
    ? { notificationType, eventId }
    : null;
}

/** The row's hold key: its recipient and `holdScopeOf`, or `null` when it is never held. */
export function holdKeyOf(row: {
  userId: number;
  notificationType: number;
  data: Record<string, unknown>;
}): HoldKey | null {
  const scope = holdScopeOf(row);
  return scope ? { userId: row.userId, ...scope } : null;
}

/**
 * The text whose hash names the key's advisory lock. Push jobs run twenty at a
 * time, so two signups that arrive together would both see "no push this hour"
 * and both send; the lock makes one of them wait and see the other's stamp.
 */
export function holdLockId(key: HoldKey): string {
  return `push-hold:${key.userId}:${key.notificationType}:${key.eventId ?? "-"}`;
}

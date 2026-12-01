import { readStored, writeStored } from "../cache";

/**
 * THE DOUBLE-TAP TIP (Thea, 2026-11-24; the web's `lib/pillTip`). A double tap
 * on a reaction pill adds or takes back yours; a tap opens who reacted, with a
 * "Dig" row that does the same. Whoever has used that row once is shown a tip
 * about the shortcut at the bottom of the next openings of the sheet — from
 * the start, so the sheet does not grow under them — at most TIP_OPENINGS
 * times, until "OK", or until they double tap themselves. Per phone.
 */
const NAME = "pill-tip";
const TIP_OPENINGS = 3;

type TipState = { learned?: boolean; shown?: number; done?: boolean };

const read = () => readStored<TipState>(NAME) ?? {};

/** A "Dig" row added or took back a reaction: the shortcut would have saved a step. */
export function noteYourRowUsed() {
  const s = read();
  if (!s.done && !s.learned) writeStored(NAME, { ...s, learned: true });
}

/** They double tapped a pill themselves, or pressed "OK": no more tip. */
export function endPillTip() {
  const s = read();
  if (!s.done) writeStored(NAME, { ...s, done: true });
}

/** Would an opening now show the tip? Only reads. */
export function pillTipDue(): boolean {
  const s = read();
  return !!s.learned && !s.done && (s.shown ?? 0) < TIP_OPENINGS;
}

/** An opening showed it: one of the TIP_OPENINGS spent. */
export function countPillTipShown() {
  const s = read();
  writeStored(NAME, { ...s, shown: (s.shown ?? 0) + 1 });
}

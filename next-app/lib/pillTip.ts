/**
 * THE DOUBLE-TAP TIP (Thea, 2026-11-24). A double tap or double click on a
 * reaction pill adds or takes back yours; a single one opens who reacted, with
 * a "Dig" row that does the same. Whoever has used that row once is shown a
 * tip about the shortcut at the bottom of the next openings of the drawer or
 * card — from the start, so the drawer does not grow under them — at most
 * TIP_OPENINGS times, until "OK", or until they double tap themselves.
 *
 * Per browser (localStorage): a convenience, so a lost record only means the
 * tip may come back.
 */
const KEY = "theta.pillTip";
const TIP_OPENINGS = 3;

type TipState = { learned?: boolean; shown?: number; done?: boolean };

function read(): TipState {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? "{}") as TipState;
  } catch {
    return {};
  }
}

function write(s: TipState) {
  try {
    localStorage.setItem(KEY, JSON.stringify(s));
  } catch {
    // Private window or blocked storage: the tip simply may come back.
  }
}

/** A "Dig" row added or took back a reaction: the shortcut would have saved a step. */
export function noteYourRowUsed() {
  const s = read();
  if (!s.done && !s.learned) write({ ...s, learned: true });
}

/** They double tapped a pill themselves, or pressed "OK": no more tip. */
export function endPillTip() {
  const s = read();
  if (!s.done) write({ ...s, done: true });
}

/** Would an opening now show the tip? Only reads. */
export function pillTipDue(): boolean {
  const s = read();
  return !!s.learned && !s.done && (s.shown ?? 0) < TIP_OPENINGS;
}

/** An opening showed it: one of the TIP_OPENINGS spent. */
export function countPillTipShown() {
  const s = read();
  write({ ...s, shown: (s.shown ?? 0) + 1 });
}

/**
 * WHAT ARRIVED SINCE LAST TIME, in a list that polls (OSO-642, OSO-1339): the
 * one rule behind the web's `NewArrivalsAnnouncer` and Native's
 * `useAnnounceArrivals`. Not what was there on arrival (the first call only
 * notes it), not older items paged in above (a number id must be newer than
 * any seen), and not what `counts` turns down (your own, a system line).
 * `at`, where a list fills in older stretches later (a conversation's tiles
 * after a jump): an item must also be newer than the newest one at the first
 * look. Both times are the server's, so a phone's clock that runs fast or
 * slow changes nothing.
 */
export type Seen<Id> = { ids: Set<Id>; newest: number; since: number };

export function takeArrivals<T extends { id: number | string }>(
  seen: Seen<T["id"]> | null,
  items: readonly T[],
  counts: (item: T) => boolean,
  at?: (item: T) => string,
): { seen: Seen<T["id"]>; fresh: number } {
  const next: Seen<T["id"]> = seen ?? {
    ids: new Set(),
    newest: -Infinity,
    since: at ? newestTime(items, at) : -Infinity,
  };
  // An item without a readable time is judged by its id alone.
  const recent = (i: T) => {
    const t = at ? Date.parse(at(i)) : NaN;
    return Number.isNaN(t) || t > next.since;
  };
  const fresh = seen
    ? items.filter((i) => !next.ids.has(i.id) && (typeof i.id !== "number" || i.id > next.newest) && recent(i) && counts(i)).length
    : 0;
  for (const i of items) {
    next.ids.add(i.id);
    if (typeof i.id === "number" && i.id > next.newest) next.newest = i.id;
  }
  return { seen: next, fresh };
}

/** The newest readable time in a list, in a loop: no spread of a long list into `Math.max`. */
function newestTime<T>(items: readonly T[], at: (item: T) => string): number {
  let newest = -Infinity;
  for (const i of items) {
    const t = Date.parse(at(i));
    if (t > newest) newest = t;
  }
  return newest;
}

/**
 * ONE LIST'S ANNOUNCER, minus the speaking: each look at the list
 * (`takeArrivals`) adds what arrived to what is still unsaid, and `announce`
 * is handed the words to say when it gets to — "2 nye beskeder" for two that
 * landed inside one gap. The web's `NewArrivalsAnnouncer` and Native's
 * `useAnnounceArrivals` each keep one per list.
 */
export function arrivalCounter<T extends { id: number | string }>(announce: (words: () => string) => void) {
  let seen: Seen<T["id"]> | null = null;
  let unsaid = 0;
  return (items: readonly T[], counts: (item: T) => boolean, say: (n: number) => string, at?: (item: T) => string) => {
    const look = takeArrivals(seen, items, counts, at);
    seen = look.seen;
    if (look.fresh === 0) return;
    unsaid += look.fresh;
    announce(() => {
      const n = unsaid;
      unsaid = 0;
      return say(n);
    });
  };
}

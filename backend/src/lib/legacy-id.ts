/**
 * Every id handed out since drizzle/0076 (OSO-883) is at least this, and every
 * id from before it is far below — so "is this an address from before the
 * random ids?" is a comparison, never a lookup. `legacy_ids` holds old -> new.
 */
export const LEGACY_ID_LIMIT = 100_000_000_000_000;

/** A number that can only be an address from before OSO-883. */
export function isLegacyId(id: number): boolean {
  return Number.isSafeInteger(id) && id > 0 && id < LEGACY_ID_LIMIT;
}

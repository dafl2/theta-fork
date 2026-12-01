/**
 * `?gruppe=` — "Søg i {gruppe}" (OSO-1282) — as the group id it names, or
 * null for anything that is not one: digits only, no leading zero, and small
 * enough to survive a JS number. `/soeg` and the app's search screen both
 * read it here.
 */
export function scopeGroupId(raw: string | null | undefined): number | null {
  if (!raw || !/^[1-9]\d*$/.test(raw)) return null;
  const n = Number(raw);
  return Number.isSafeInteger(n) ? n : null;
}

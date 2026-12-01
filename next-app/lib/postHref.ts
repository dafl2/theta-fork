/**
 * THE ROUTE'S HALF OF `/grupper/{slug}/opslag/{id}` — the sibling of
 * `parseUserId` in `lib/profileHref.ts`, and deliberately the same shape.
 *
 * It lives here rather than in the page for the reason that file gives for its
 * own: a segment parser in a server component cannot be tested without booting
 * one, and a server component cannot share a function with a `"use client"`
 * module at all. Both sides of this route need the SAME answer, which is the
 * whole point.
 *
 * WHY BOTH SIDES NEEDING THE SAME ANSWER IS NOT A STYLE POINT. The page used
 * `Number(id)` and `SinglePostClient` used `parseInt(id, 10)`, and the two
 * disagree on more than edge cases:
 *
 *     "7e2"    Number -> 700    parseInt -> 7
 *     "0x10"   Number -> 16     parseInt -> 0
 *     "12abc"  Number -> NaN    parseInt -> 12
 *
 * Once the page began SEEDING the client's cache (OSO-673), that disagreement
 * stopped being harmless: the server read post 700 and handed it to
 * `useFeedItem(7, …)`, which wrote post 700's document under
 * `["v1","post",7]` — the wrong post's body, in the HTML, at another post's
 * URL, until the 1 Hz poll replaced it.
 *
 * The regex is `parseUserId`'s, and it is the strict half of the fix: neither
 * `7e2` nor `0x10` nor a leading zero is an address on this route, so none of
 * them resolves to a post at all. Only the canonical spelling does.
 */
export function parsePostId(raw: string): number | null {
  if (!/^[1-9][0-9]*$/.test(raw)) return null;
  const id = Number(raw);
  return Number.isSafeInteger(id) ? id : null;
}

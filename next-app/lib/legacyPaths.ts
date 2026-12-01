import { RESERVED_SEGMENTS } from "@/lib/groupSlug";
import type { LegacyKind } from "@/lib/api/legacy-ids";

/**
 * ADDRESSES FROM BEFORE OSO-883, AND WHAT EACH PART MAPS TO.
 *
 * Every id became a random 15-digit number, and a group's address became
 * `/grupper/{id}`. Links from before — in mail, in chats, in bookmarks — carry
 * a group's old slug or an old sequential id (at most 14 digits).
 * `middleware.ts` asks `planLegacyRedirect` which parts of a path are old and
 * answers with ONE 308 to the current address, however many there are
 * (`/grupper/albumklubben/opslag/187`).
 *
 * THE PLAN IS PURE AND CHEAP, AND THAT IS THE POINT: it runs on every page
 * request, so it only splits the path and tests a few regexes. A current
 * address comes back `null` and costs no lookup at all; only a path that
 * actually carries an old part makes the middleware ask the backend.
 */

/** A sequential id from before OSO-883: 1–14 digits. */
const LEGACY_INT = /^[1-9][0-9]{0,13}$/;

/** A current id: random, 15 digits. */
const CURRENT_ID = /^[1-9][0-9]{14}$/;

/** One old part to map: the path segment at `at`, or the `traad` query param. */
export interface LegacyLookup {
  kind: LegacyKind;
  old: string;
  at: number | "traad";
}

function intAt(segments: string[], at: number, kind: LegacyKind): LegacyLookup | null {
  const old = segments[at];
  return old !== undefined && LEGACY_INT.test(old) ? { kind, old, at } : null;
}

/**
 * The group segment of `/grupper/{seg}` or `/gruppe-kanal/{seg}`: an old
 * numeric id or an old slug, or null when it is a current id or one of the
 * sibling routes (`mine`, `opret`).
 */
function groupAt(segments: string[]): LegacyLookup | null {
  const seg = segments[1];
  if (seg === undefined || CURRENT_ID.test(seg)) return null;
  if (segments[0] === "grupper" && RESERVED_SEGMENTS.has(seg)) return null;
  try {
    return { kind: "group", old: decodeURIComponent(seg), at: 1 };
  } catch {
    return null; // a malformed escape is no address at all
  }
}

/** The old parts of this address, the group's first when it has one; empty for none. */
export function planLegacyRedirect(pathname: string, searchParams: URLSearchParams): LegacyLookup[] {
  const segments = pathname.split("/").filter(Boolean);
  const parts: (LegacyLookup | null)[] = [];
  switch (segments[0]) {
    case "grupper":
      parts.push(groupAt(segments));
      if (segments[2] === "opslag") parts.push(intAt(segments, 3, "post"));
      if (segments[2] === "dokumenter") parts.push(intAt(segments, 3, "document"));
      break;
    case "gruppe-kanal": {
      parts.push(groupAt(segments));
      const traad = searchParams.get("traad");
      if (traad && LEGACY_INT.test(traad)) parts.push({ kind: "post", old: traad, at: "traad" });
      break;
    }
    case "opslag":
      parts.push(intAt(segments, 1, "post"));
      break;
    case "profil":
      parts.push(intAt(segments, 1, "user"));
      break;
    case "begivenheder":
      parts.push(intAt(segments, 1, "event"));
      if (segments[2] === "opslag") parts.push(intAt(segments, 3, "post"));
      break;
    case "beskeder":
      parts.push(intAt(segments, 1, "conversation"));
      break;
    case "afgoerelser":
      parts.push(intAt(segments, 1, "notification"));
      break;
  }
  return parts.filter((p): p is LegacyLookup => p !== null);
}

/**
 * The address to redirect to, given what each part resolved to (`null` for a
 * 404) — or `null` when there is nothing to redirect to: no part resolved, or
 * the GROUP did not, in which case the page 404s exactly as it always did. A
 * part that did not resolve is otherwise left as it was, for the page it lands
 * on to answer for.
 */
export function applyLegacyPlan(
  parts: LegacyLookup[],
  resolved: (number | null)[],
  url: URL,
): URL | null {
  const groupUnresolved = parts.some((p, i) => p.kind === "group" && resolved[i] === null);
  if (groupUnresolved || resolved.every((id) => id === null)) return null;

  const segments = url.pathname.split("/").filter(Boolean);
  const next = new URL(url);
  parts.forEach((part, i) => {
    const id = resolved[i];
    if (id === null) return;
    if (part.at === "traad") next.searchParams.set("traad", String(id));
    else segments[part.at] = String(id);
  });
  next.pathname = `/${segments.join("/")}`;
  return next;
}

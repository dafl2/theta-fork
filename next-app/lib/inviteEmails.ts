/**
 * AN INVITE-ONLY EVENT'S LIST, AS TYPED OR PASTED (invite-only events spec).
 *
 * The list comes from outside Theta — a spreadsheet column, a newsletter's
 * export — so the box takes whatever separates the addresses there: commas,
 * semicolons, spaces, tabs, newlines. Each entry is trimmed and lower-cased
 * the way `PUT /events/{id}/invitees` stores it, so `Anna@X.dk` and
 * `anna@x.dk` are one person here as they are on the server, and the preview
 * counts what will be saved rather than what was typed.
 *
 * Validity is zod's `email()` pattern, the one the server checks with, so an
 * address the preview calls valid is not refused with a 422 at save.
 */

/** The server caps a list at this many addresses. */
export const MAX_INVITEES = 5000;

const SEPARATORS = /[\s,;]+/;
const LINES = /\r?\n/;
/** Zod 4's `z.email()` default pattern. */
const EMAIL = /^(?!\.)(?!.*\.\.)([a-z0-9_'+\-.]*)[a-z0-9_+-]@([a-z0-9][a-z0-9-]*\.)+[a-z]{2,}$/;
/** A pasted `<bo@x.dk>` or `"bo@x.dk"`: the address inside. */
const WRAPPING = /^[<"']+|[>"']+$/g;
/**
 * A mail client's `Bo Hansen <bo@x.dk>` (Outlook, Gmail): the name before the
 * brackets is not an address, so it goes. A quoted name may hold a comma
 * (`"Hansen, Bo" <bo@x.dk>`).
 */
const NAMED_ADDRESS = /(?:"[^"]*"|[^,;<>"])*<([^<>\s]+)>/g;

/**
 * Where a problem sits, 1-based, so the box can number its lines and the
 * message under it can point at one in a list of hundreds.
 */
export interface InvalidInviteLine {
  line: number;
  /** The unreadable entries on that line, as typed (trimmed). */
  entries: string[];
}

export interface DuplicateInvite {
  email: string;
  line: number;
  /** Where the address was first typed. */
  firstLine: number;
}

export interface ParsedInviteEmails {
  /** Each address once, in the order first typed. */
  valid: string[];
  /** Each line with something unreadable on it, in order. */
  invalid: InvalidInviteLine[];
  /** Every repeat of an address already seen, one entry per repeat. */
  duplicates: DuplicateInvite[];
}

export function parseInviteEmails(text: string): ParsedInviteEmails {
  const valid: string[] = [];
  const invalid: InvalidInviteLine[] = [];
  const duplicates: DuplicateInvite[] = [];
  const firstLine = new Map<string, number>();
  text.split(LINES).forEach((lineText, index) => {
    const line = index + 1;
    const bad: string[] = [];
    for (const raw of lineText.replace(NAMED_ADDRESS, " $1 ").split(SEPARATORS)) {
      const entry = raw.trim().replace(WRAPPING, "").trim();
      if (!entry) continue;
      const email = entry.toLowerCase();
      if (!EMAIL.test(email)) {
        bad.push(entry);
        continue;
      }
      const first = firstLine.get(email);
      if (first !== undefined) {
        duplicates.push({ email, line, firstLine: first });
        continue;
      }
      firstLine.set(email, line);
      valid.push(email);
    }
    if (bad.length > 0) invalid.push({ line, entries: bad });
  });
  return { valid, invalid, duplicates };
}

/** What saving `next` over `current` changes: both already normalised. */
export function diffInvitees(current: string[], next: string[]): { added: string[]; removed: string[] } {
  const before = new Set(current);
  const after = new Set(next);
  return {
    added: next.filter((email) => !before.has(email)),
    removed: current.filter((email) => !after.has(email)),
  };
}

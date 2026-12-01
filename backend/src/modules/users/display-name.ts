import { ANONYMOUS_DISPLAY_NAME } from "../../lib/anonymous.ts";
import { t } from "../../lib/i18n.ts";
import sharedMessages from "../../messages/shared.ts";

/**
 * THE ONE PLACE A PERSON'S LABEL IS DECIDED — ruling O-21
 *
 * `username` left the v1 wire, so `name` is the only human label a client
 * gets. `users.name` is NULLABLE (it always was; every render site in the app
 * was `name || username`), which means that without the handle a row with no
 * name is a PERSON WITH NO LABEL AT ALL — an avatar, an id and a blank line
 * where the name goes.
 *
 * There is exactly one row like that in the corpus today (`ux-tester`), which
 * is precisely why this must be decided on the server rather than left to the
 * clients: a fallback that fires once in 100,951 rows is a fallback three
 * clients implement differently and nobody notices for a year. Deciding it
 * here also keeps the DECISION in one place when `UserSummary.name` is
 * eventually tightened to a non-nullable `z.string()`.
 *
 * THE LABEL IS `Bruger {id}`. Danish, because every string on this surface is;
 * the id, because it is already in the same object, so the label leaks nothing
 * and is stable across renames. Not "Anonym" — `is_anonymous` is a real,
 * different fact about a POST, and `CommentItem.tsx` used to de-anonymise a
 * comment by comparing a username against the literal string `"anonym"`. A
 * second string that means "no name" is how that comes back.
 *
 * A BLANK name is treated as a missing one. `PATCH /me` refuses `""` (the body
 * schema trims and requires one character), but the migrated corpus predates
 * that rule.
 */
export function displayName(user: { id: number; name: string | null }): string {
  const trimmed = user.name?.trim();
  return trimmed != null && trimmed !== "" ? trimmed : sharedMessages.da.unnamedUser(user.id);
}

/**
 * `displayName()` for text read in the reader's own language: mail and push,
 * rendered under the recipient's `withLocale`. Same rule, but the fallback
 * follows the current locale. The API keeps `displayName()`'s Danish label.
 */
export function localDisplayName(user: { id: number; name: string | null }): string {
  const trimmed = user.name?.trim();
  return trimmed != null && trimmed !== "" ? trimmed : t(sharedMessages).unnamedUser(user.id);
}

/**
 * A label stored in a notification's `data.display_name`, for mail and push.
 * The two labels the server wrote itself ("Anonym", `Bruger {id}`) are put in
 * the current locale; a person's own name is left alone.
 */
export function localStoredName(label: string): string {
  if (label === ANONYMOUS_DISPLAY_NAME) return t(sharedMessages).anonymous;
  // Recognised by re-rendering the Danish label, not by a copy of its wording.
  const digits = /\d+/.exec(label)?.[0];
  const id = digits === undefined ? null : Number(digits);
  return id !== null && label === displayName({ id, name: null })
    ? t(sharedMessages).unnamedUser(id)
    : label;
}

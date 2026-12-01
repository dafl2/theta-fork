import sharedMessages from "../messages/shared.ts";

/**
 * What an anonymous author is called — one definition.
 *
 * This is what `next-app` renders wherever an author is hidden: the post
 * serializer, the comment serializer, the notification payload and the
 * read-time identity resolution in `src/data/notifications.ts` all emit it. It
 * used to be declared three times — once in `modules/content/serialize.ts`,
 * once in `modules/notifications/producers.ts` (with a comment explaining that
 * it was a deliberate restatement) and once more implicitly in the tests.
 * Three copies of a string that MUST match is how "Anonym" ends up disagreeing
 * with itself between a post and the notification about it.
 *
 * It was a pair: `ANONYMOUS_USERNAME = "anonym"` sat beside it and went into
 * `data.username` on every anonymised notification; ruling O-22 deleted
 * `users.username`, so a placeholder handle names a field nothing has any
 * more. The display name is the whole of it now.
 *
 * It is a value on the wire, not display text the frontend picks: the bell
 * reads `data.display_name` straight out of the payload.
 */

/** The Danish word is the stored and wire value; only rendered text translates it (`localStoredName`). */
export const ANONYMOUS_DISPLAY_NAME = sharedMessages.da.anonymous;

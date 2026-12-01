import { mentionShown } from "../../lib/markdown.ts";
import { displayName } from "../users/display-name.ts";
import type { MentionLookups } from "./mentions.ts";

/**
 * `@[42]` IN PLAIN TEXT — WHAT A NOTIFICATION SAYS OUT LOUD
 *
 * `@[42]` is the ONLY form a mention is stored in: the composer writes it
 * (spec §1.2) and the ETL rewrote every migrated `@handle` into it. Inside the
 * app that is invisible, because `renderMarkdown` resolves it to
 * "@Anna Nielsen" at write time and the reader only ever sees `body_html`.
 *
 * A NOTIFICATION DOES NOT GO THROUGH THAT RENDERER. Its excerpt is
 * `excerpt(post.bodyRaw)` — deliberately the raw, because excerpting the
 * cooked HTML is what the plugin did and it had to unpick anchors afterwards
 * — and the raw still holds the id. So every email, every push and every bell
 * row about a post naming somebody read "@[181] hej" (OSO-445): *I am not a
 * number.*
 *
 * This is `Theta::Mentions` (`discourse-plugin/lib/theta/mentions.rb`) for the
 * one shape that survives, and it keeps that file's structural lesson: THE
 * LOOKUP IS SEPARATE FROM THE REWRITE. Its header — "every list endpoint here
 * is polled at 1s, so a `User.where` hidden inside a per-post rewrite is one
 * query per post per second per viewer" — is exactly as true of
 * `GET /notifications`. Collect the ids for the whole batch, resolve them
 * once, hand the map to the rewrite.
 *
 * WHY A REGEX HERE AND A PARSER RULE THERE. `src/lib/markdown.ts` reads
 * mentions with a markdown-it inline rule, because it works on SOURCE, where
 * structure is still expressible. This one works on an already-FLATTENED
 * excerpt, where it is not: `excerpt()` deletes the backticks, the emphasis
 * marks and the link syntax and keeps the text, so by the time this runs there
 * is no code fence left to respect and no parser could find one. The
 * word-start guard is kept, because that one is about the text and not about
 * the markup.
 *
 * THE COST, STATED RATHER THAN PAPERED OVER: a body containing a mention
 * INSIDE CODE — `` `@[42]` `` — renders as the literal `@[42]` on the page,
 * because the parser knows it is code, and reads as "@Anna Nielsen" in the
 * mail, because the excerpt no longer says so. It is a one-way divergence
 * (a name where the page shows an id, never the reverse), it discloses only a
 * display name that the same excerpt's reader can already see on the post, and
 * closing it means excerpting from the rendered HTML — which is what the
 * plugin did and what `excerpt()`'s own header explains it stopped doing. The
 * honest exit is for the notification to carry the mention ids the parser
 * found at write time, not for this function to grow a parser.
 *
 * AN ID THAT DOES NOT RESOLVE STAYS LITERAL, exactly as it does in the post
 * body: `renderMarkdown` linkifies only a mention it was handed a user for, so
 * a mention of a deleted account reads `@[42]` on the page. Inventing
 * "@Bruger 42" here would make the email say something the post does not.
 */

/**
 * `@[<digits>]`, at a word start.
 *
 * THE GUARD IS A LOOKBEHIND AND HAS TO BE. Written as a consuming group —
 * `/(^|[^\w@])@\[(\d{1,16})\]/g` — it eats the character before the match, and
 * that character is the only word boundary the NEXT match has: `@[1]@[2]`
 * resolved the first and left the second as a raw id, and `@[1]@[2]@[3]`
 * resolved the first and third. Back-to-back mentions are not exotic —
 * `renderMarkdown` linkifies both, so the page showed two names while the
 * email showed a name and a number, which is the bug this file exists to fix,
 * one character further along.
 *
 * Bounded at 16 digits by the same rule as `readMentionId`: an id is digits,
 * and a run longer than any real id is not one.
 */
export const MENTION_IN_TEXT = /(?<![\w@])@\[(\d{1,16})(?:\|[^|\]\n]{1,80})?\]/g;

/** Every user id mentioned by these texts, de-duplicated. */
export function mentionIdsInText(texts: readonly (string | null | undefined)[]): number[] {
  const ids = new Set<number>();
  for (const text of texts) {
    if (!text) continue;
    for (const match of text.matchAll(MENTION_IN_TEXT)) {
      const id = Number(match[1]);
      if (Number.isSafeInteger(id) && id > 0) ids.add(id);
    }
  }
  return [...ids];
}

/** id -> the label a reader is shown, which is `displayName` and nothing else. */
export type MentionLabels = ReadonlyMap<number, string>;

/**
 * Resolve every mention in a batch of texts. ONE query for the whole batch —
 * and none at all when nothing is mentioned, which is the common case.
 */
export async function mentionLabelsFor(
  texts: readonly (string | null | undefined)[],
  lookups: MentionLookups,
  /** Mail and push pass `localDisplayName`, for the recipient's language. */
  label: (user: { id: number; name: string | null }) => string = displayName,
): Promise<MentionLabels> {
  const ids = mentionIdsInText(texts);
  if (ids.length === 0) return new Map();

  const labels = new Map<number, string>();
  for (const user of await lookups.byIds(ids)) {
    labels.set(user.id, label({ id: user.id, name: user.name ?? null }));
  }
  return labels;
}

/**
 * BOTH TOKEN FORMS, IN ONE PASS — and it has to be one pass (OSO-681 review).
 *
 * Two sequential `replace` calls re-evaluate the second pattern's lookbehind
 * against the FIRST pass's output: rewriting `@[alle]@[42]` to `@alle@[42]`
 * first turns the character before `@[42]` into the word char `e`, and the
 * id stays a raw token in every excerpt — the exact back-to-back regression
 * `MENTION_IN_TEXT`'s own header warns about, one rewrite further along.
 * (Ids first mirrors it: `@[42]@[alle]` breaks instead.) A single alternation
 * evaluates every lookbehind against the ORIGINAL text, which is also what
 * the parser's boundary is defined over.
 *
 * `alle` is rewritten UNCONDITIONALLY at that boundary, where an id is
 * rewritten only when a label was resolved. The id's gate exists because an
 * id can point at a deleted account and inventing a name would say something
 * the page does not; "@alle" has no account to be wrong about — it is what
 * the author typed the chip as. The cost, stated: a body where `@[alle]`
 * stayed LITERAL on the page (a regular member hand-typed the token, so
 * `composePost` refused to authorize it) reads "@alle" in the excerpt. Same
 * one-way, name-where-the-page-shows-a-token divergence as the code-fence
 * case above, and it discloses nothing.
 */
const MENTION_TOKEN_IN_TEXT = /(?<![\w@])@\[(?:(\d{1,16})(?:\|([^|\]\n]{1,80}))?|alle)\]/g;

/**
 * `"@[42] hej"` -> `"@Anna Nielsen hej"`, and a trimmed `@[42|Anna]` ->
 * `"@Anna"` by the renderer's own rule (`mentionShown`, OSO-1127). Unknown
 * ids are left alone.
 */
export function applyMentionLabels(text: string, labels: MentionLabels): string {
  return text.replace(MENTION_TOKEN_IN_TEXT, (whole, id?: string, short?: string) => {
    if (id === undefined) return "@alle";
    const label = labels.get(Number(id));
    return label === undefined ? whole : `@${mentionShown(label, short)}`;
  });
}

import { extractMentionUserIds, type ResolvedMention } from "../../lib/markdown.ts";

/**
 * RESOLVING A MENTION — AND THERE IS ONLY ONE FORM LEFT TO RESOLVE
 *
 * A mention reaches the backend as `@[42]`: the mention dropdown holds a user
 * id and a display name, `serializeEditorToRaw` writes the id form (spec
 * §1.2), and `@[42]` is what the parser, the renderer and the `post_mentions`
 * rows all agree on.
 *
 * THE HANDLE FORM IS GONE, WITH THE COLUMN — ruling O-22. This function used
 * to have a second half that resolved `@niels` through
 * `contentRepo.lookupUsernames` / `dmsRepo.findUsersByUsernames`, both of which
 * matched `users.username_lower`. That column does not exist any more
 * (drizzle/0023), so those two repository functions were deleted rather than
 * rewritten — there is nothing to rewrite them against.
 *
 * WHAT THAT COSTS, STATED PLAINLY. A `@niels` in a body the ETL has not
 * rewritten to `@[id]` renders as literal text and notifies nobody. That is
 * O-22's own answer to the same question about search — "a handle search now
 * matches NOTHING, which is the honest answer" — and it is exactly why the ETL
 * rewrite matters. `extractMentions` in src/lib/markdown.ts still parses
 * handles FOR THE ETL and for nothing else.
 *
 * WHY THIS IS STILL A MODULE RATHER THAN A CALL AT EACH WRITE PATH. Three
 * write paths (posts, DMs, broadcast fan-out) have to agree on what a mention
 * IS, and they have already disagreed once: batch 7 changed the editor to
 * `@[${id}]` while every write path still called `extractMentions`, which
 * returns the handle half and is documented never to return an id — so a
 * mention composed in the product parsed to nothing, was stored as the inert
 * literal `@[42]`, wrote no row and notified nobody, in all three. The rule
 * lives here; the callers pass their own repository in.
 *
 * DEDUPED BY ID. A body may name the same person twice; the reader gets one
 * `post_mentions` row and one notification.
 */
export interface MentionLookups {
  byIds: (ids: number[]) => Promise<ResolvedMention[]>;
}

export async function resolveMentions(
  raw: string,
  lookups: MentionLookups,
): Promise<ResolvedMention[]> {
  return resolveMentionUserIds(extractMentionUserIds(raw), lookups);
}

/**
 * The lookup half alone, for a caller that has ALREADY PARSED — `composePost`
 * needs both this and `mentionsEveryone` from the same `extractMentionRefs`
 * call, and parsing the body through markdown-it twice per write to throw
 * half the answer away was the review's finding, not a design.
 */
export async function resolveMentionUserIds(
  userIds: readonly number[],
  lookups: MentionLookups,
): Promise<ResolvedMention[]> {
  if (userIds.length === 0) return [];

  const seen = new Map<number, ResolvedMention>();
  for (const mention of await lookups.byIds([...userIds])) {
    if (!seen.has(mention.id)) seen.set(mention.id, mention);
  }
  return [...seen.values()];
}

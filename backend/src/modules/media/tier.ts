import type { DataContext } from "../../data/context.ts";
import { mediaRepo } from "../../data/index.ts";
import { cachedPublicTier, rememberPublicTier } from "./cache.ts";

/**
 * "SIGN THIS URL, OR DO NOT" — for a whole page, in at most one statement
 *
 * §1.11 splits media URLs in two: public scope is a plain immutable URL,
 * private scope carries `?exp=&sig=`. Deciding which is a QUERY — the tier is
 * `referencedAndVisible` evaluated for the anonymous viewer, because
 * `uploads.secure` was dropped (drizzle/0011, §6.1 ruling 11) so that there is
 * exactly one predicate and not a hand-maintained column beside it.
 *
 * A serializer building a feed page needs sixty of those answers. This is the
 * two-layer resolution that makes that affordable:
 *
 *   1. the per-id memo (`modules/media/cache.ts`), which answers for free and
 *      is correct because a public verdict does not depend on the viewer;
 *   2. ONE batched statement (`mediaRepo.publicTierFor`) for whatever missed.
 *
 * THE TEMPTING SHORTCUT IS THE ONE TO REFUSE. An assembler that already knows
 * the group's privacy could derive the tier from it without a query. That is a
 * SECOND statement of the rule, which is precisely what `src/data/media.ts`'s
 * header refuses — "a tier table written out by hand is a second predicate by
 * another name" — and it would be wrong for every class whose reference is not
 * the group (avatars, profile covers, DM attachments, unreferenced uploads).
 *
 * FAILURE DIRECTION. An id this cannot answer for is treated as PROTECTED and
 * gets signed. A wrong "public" is a leak; a wrong "protected" is a signature
 * nobody needed. Nothing here can produce the first.
 */
export async function publicTierSet(
  ctx: DataContext,
  uploadIds: readonly (number | null | undefined)[],
): Promise<Set<number>> {
  const ids = [
    ...new Set(uploadIds.filter((id): id is number => typeof id === "number" && id > 0)),
  ];
  if (ids.length === 0) return new Set();

  const known = new Set<number>();
  const unknown: number[] = [];
  for (const id of ids) {
    if (cachedPublicTier(id)) known.add(id);
    else unknown.push(id);
  }

  if (unknown.length > 0) {
    const fresh = await mediaRepo.publicTierFor(ctx, unknown);
    for (const id of fresh) {
      known.add(id);
      rememberPublicTier(id);
    }
  }

  return known;
}

/** The single-id form, for the resources that genuinely have one upload. */
export async function isPublicTier(
  ctx: DataContext,
  uploadId: number,
): Promise<boolean> {
  return (await publicTierSet(ctx, [uploadId])).has(uploadId);
}

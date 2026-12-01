import type { DataContext } from "../../../data/context.ts";
import { verificationsRepo } from "../../../data/index.ts";
import { isInteropEnabled } from "../flag.ts";

/**
 * THE VERIFICATION BADGE NEXT TO A NAME (contracts §6)
 *
 * A provider names one claim as its badge (`verification_providers.badge_claim`,
 * e.g. "Formand · DN Hjørring"). It is shown next to a person's name on posts
 * and comments in groups that have a rule over that provider — where the
 * membership means something — and on their profile.
 *
 * Other people's verifications are not readable (`user_verifications_own`),
 * so the string comes from `app_verification_badges` (drizzle/0114), which
 * returns that one claim and nothing else.
 */
export interface VerificationBadge {
  text: string;
  provider: { slug: string; shortName: string };
}

export const badgeKey = (userId: number, groupId: number): string => `${userId}:${groupId}`;

/**
 * The badge for each (author, group) pair whose group has a rule over a
 * provider the author holds a badge from. Keyed by `badgeKey`. When a group
 * has rules over several such providers, the first by name wins.
 */
export async function authorBadgesFor(
  ctx: DataContext,
  pairs: { userId: number; groupId: number }[],
): Promise<Map<string, VerificationBadge>> {
  const out = new Map<string, VerificationBadge>();
  if (!isInteropEnabled() || pairs.length === 0) return out;

  const groupIds = [...new Set(pairs.map((p) => p.groupId))];
  const ruled = await verificationsRepo.providersWithRulesIn(ctx, groupIds);
  if (ruled.length === 0) return out;
  const providersOf = new Map<number, Set<number>>();
  for (const r of ruled) providersOf.set(r.groupId, (providersOf.get(r.groupId) ?? new Set()).add(r.providerId));

  const authors = [...new Set(pairs.filter((p) => providersOf.has(p.groupId)).map((p) => p.userId))];
  const badges = await verificationsRepo.verificationBadges(ctx, authors);
  if (badges.length === 0) return out;
  const providers = new Map((await verificationsRepo.listProviders(ctx)).map((p, i) => [p.id, { ...p, order: i }]));

  for (const { userId, groupId } of pairs) {
    const allowed = providersOf.get(groupId);
    if (!allowed) continue;
    const best = badges
      .filter((b) => b.userId === userId && allowed.has(b.providerId) && providers.has(b.providerId))
      .sort((a, b) => providers.get(a.providerId)!.order - providers.get(b.providerId)!.order)[0];
    if (!best) continue;
    const p = providers.get(best.providerId)!;
    out.set(badgeKey(userId, groupId), { text: best.badge, provider: { slug: p.slug, shortName: p.shortName } });
  }
  return out;
}

/** Every badge a person holds, by provider name — for their profile. */
export async function profileBadgesFor(ctx: DataContext, userId: number): Promise<VerificationBadge[]> {
  if (!isInteropEnabled()) return [];
  const badges = await verificationsRepo.verificationBadges(ctx, [userId]);
  if (badges.length === 0) return [];
  const providers = await verificationsRepo.listProviders(ctx);
  return providers.flatMap((p) => {
    const b = badges.find((x) => x.providerId === p.id);
    return b ? [{ text: b.badge, provider: { slug: p.slug, shortName: p.shortName } }] : [];
  });
}

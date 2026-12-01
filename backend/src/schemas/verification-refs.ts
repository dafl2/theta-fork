import { z } from "zod";

/**
 * The two small shapes external verification (contracts §6) adds to OTHER
 * resources — a group's join requirement, and the badge beside an author's
 * name. A leaf module, with no imports from the other schema files, so
 * `groups.ts`, `posts.ts` and `user.ts` can take them without an import cycle.
 */

export const VerificationProviderRefSchema = z
  .object({
    /** The provider's slug: `/me/verifications/{slug}/start` starts its flow. */
    slug: z.string(),
    name: z.string(),
    shortName: z.string(),
    /** The provider's own button labels ("Bekræft …-medlemskab", "Bliv medlem af …"). */
    verifyLabel: z.string(),
    signupLabel: z.string().nullable(),
  })
  .meta({ id: "VerificationProviderRef" });

/**
 * What a group asks of a joiner: a verification with `provider` whose claims
 * meet the group's `require` rules. `satisfied` is the viewer's standing —
 * `false` for an anonymous viewer and for anybody without a matching
 * verification, who are offered the provider's buttons instead of "Bliv
 * medlem".
 */
export const JoinRequirementSchema = z
  .object({
    provider: VerificationProviderRefSchema,
    satisfied: z.boolean(),
  })
  .meta({ id: "JoinRequirement" });

/**
 * The provider's badge for a person ("Formand · DN Hjørring"), from its
 * `badge_claim`. On a post or comment only in groups with a rule over that
 * provider; on a profile always.
 */
export const VerificationBadgeSchema = z
  .object({
    text: z.string(),
    provider: z.object({ slug: z.string(), shortName: z.string() }),
  })
  .meta({ id: "VerificationBadge" });

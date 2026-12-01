import { z } from "zod";
import { timestamp } from "./common.ts";
import { GroupSummarySchema } from "./groups.ts";
import { VerificationProviderRefSchema } from "./verification-refs.ts";

/**
 * `/me/verifications` and `/verification-providers` — contracts §6.
 */

export const VerificationProviderSchema = VerificationProviderRefSchema;

export const MyVerificationSchema = z
  .object({
    provider: z
      .object({ slug: z.string(), name: z.string(), shortName: z.string() })
      .meta({ id: "VerificationProviderSummary" }),
    verifiedAt: timestamp(),
    /** The provider's badge claim, or `null` when it names none. */
    badge: z.string().nullable(),
    /** Everything the provider said in its latest word (callback or event). */
    claims: z.record(z.string(), z.unknown()),
    /**
     * The groups the person is in BECAUSE of this verification (an
     * `auto_join` rule over this provider made the membership). Removing the
     * verification takes them out of these.
     */
    groups: z.array(GroupSummarySchema),
  })
  .meta({ id: "MyVerification" });

export const VerificationSlugParams = z.object({
  slug: z.string().min(1).max(64),
});

export const StartVerificationQuery = z.strictObject({
  /** A path on this Theta to come back to; anything else becomes `/`. */
  returnTo: z.string().max(1000).optional(),
  /** `1`: open the provider's sign-up form rather than its login. */
  signup: z.enum(["1", "0", "true", "false"]).optional(),
});

/**
 * NOT strict, and deliberately: this is the provider's redirect, and the
 * parameters on it are the PROVIDER's — RFC 9207 added `iss`, OpenID Session
 * Management adds `session_state` — so an unknown one is not a client's typo
 * to refuse but a third party's addition to ignore.
 */
export const CallbackQuery = z.looseObject({
  code: z.string().max(2048).optional(),
  state: z.string().max(4096).optional(),
  iss: z.string().max(2048).optional(),
  error: z.string().max(256).optional(),
  error_description: z.string().max(2048).optional(),
});

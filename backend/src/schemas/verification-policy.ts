import { z } from "zod";

/**
 * MANDATORY VERIFICATION (OSO-1577): the rule as `GET /meta` states it, and a
 * person's standing under it as `Me` does. A leaf file (zod only), because
 * `Me` and the platform document both carry it. The rest of the feature's
 * shapes are in `identity-verification.ts`.
 */

/** `YYYY-MM-DD`: the day verification becomes mandatory (00:00 Danish time). */
const requiredFrom = () => z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable();

export const VerificationPolicySchema = z
  .object({
    /** `null`: verification is not (going to be) mandatory. A future date is announced, not yet enforced. */
    requiredFrom: requiredFrom(),
    /** The date is reached: an unverified account is read-only. */
    enforced: z.boolean(),
  })
  .meta({ id: "VerificationPolicy" });

export const MeVerificationSchema = z
  .object({
    /** MitID, or "Verificeret af Theta". */
    isVerified: z.boolean(),
    /** Which of the two; MitID when both. `null` when unverified. */
    method: z.enum(["mitid", "theta"]).nullable(),
    requiredFrom: requiredFrom(),
    enforced: z.boolean(),
  })
  .meta({ id: "MeVerification" });

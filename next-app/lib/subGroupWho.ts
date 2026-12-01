/**
 * "HVEM KAN FINDE OG BLIVE MEDLEM?" (D17, OSO-1452, Niels 2026-11-09).
 *
 * A sub-group asks one question where it used to ask two ("Hvem er gruppen
 * for?" beside Offentlig / Privat / Skjult), because "Kun medlemmer af X" +
 * "Offentlig" read like a contradiction. Each answer is a pair the server
 * already knows, `audience` + `privacyLevel`:
 *
 *   members            members_only + public_group
 *   membersApproval    members_only + private_group
 *   everyone           open         + public_group
 *   everyoneApproval   open         + private_group
 *   invited            members_only + secret_group
 *
 * `open + secret_group` has no answer of its own: an older sub-group saved
 * that way shows as "Kun inviterede", and is left as it is until another
 * answer is chosen (`whoPatch` sends only what changes).
 *
 * Top-level groups have no audience and keep Offentlig / Privat / Skjult.
 * The app reads this file too (mobile/src/admin/settings), so web and app map
 * the same way; it imports nothing for that reason.
 */

export type Who = "members" | "membersApproval" | "everyone" | "everyoneApproval" | "invited";
export type WhoAudience = "open" | "members_only";
export type WhoLevel = "public_group" | "private_group" | "secret_group";
export type WhoPair = { audience: WhoAudience; privacyLevel: WhoLevel };

/** In the order the question lists them; the first is a new sub-group's default. */
export const WHO_CHOICES = ["members", "membersApproval", "everyone", "everyoneApproval", "invited"] as const satisfies readonly Who[];

export const WHO_PAIRS: Record<Who, WhoPair> = {
  members: { audience: "members_only", privacyLevel: "public_group" },
  membersApproval: { audience: "members_only", privacyLevel: "private_group" },
  everyone: { audience: "open", privacyLevel: "public_group" },
  everyoneApproval: { audience: "open", privacyLevel: "private_group" },
  invited: { audience: "members_only", privacyLevel: "secret_group" },
};

/** The answer a saved sub-group shows. No audience reads as `open`, as the settings always have. */
export function whoOf(audience: WhoAudience | null | undefined, privacyLevel: WhoLevel): Who {
  if (privacyLevel === "secret_group") return "invited";
  const open = (audience ?? "open") === "open";
  if (privacyLevel === "private_group") return open ? "everyoneApproval" : "membersApproval";
  return open ? "everyone" : "members";
}

/** What an answer writes: the pair's fields that change, and approval when it must go off. */
export type WhoPatch = Partial<WhoPair> & { requiresApproval?: false };

/**
 * What choosing `next` writes: only the fields that change, and nothing when
 * the answer is the one already shown (an `open + secret_group` group keeps
 * its `open` when "Kun inviterede" is chosen again).
 *
 * Going back to a public answer also turns "Kræver godkendelse" off when it is
 * on: the server forces it on for Privat and Skjult and never clears it, and
 * the public answers say people "blive medlem" (review of #908, round 1).
 */
export function whoPatch(
  saved: { audience?: WhoAudience | null; privacyLevel: WhoLevel; requiresApproval?: boolean },
  next: Who,
): WhoPatch {
  if (whoOf(saved.audience, saved.privacyLevel) === next) return {};
  const pair = WHO_PAIRS[next];
  const toPublic = pair.privacyLevel === "public_group" && saved.privacyLevel !== "public_group";
  return {
    ...(pair.audience !== (saved.audience ?? "open") ? { audience: pair.audience } : {}),
    ...(pair.privacyLevel !== saved.privacyLevel ? { privacyLevel: pair.privacyLevel } : {}),
    ...(toPublic && saved.requiresApproval ? { requiresApproval: false as const } : {}),
  };
}

/**
 * The app's removal review (D5) is reached with only the new level in its
 * address: what its confirm writes, the same answer's patch with the
 * audience always members-only, so approval goes off there too (review of
 * #908, round 2).
 */
export function flipPatch(
  saved: { audience?: WhoAudience | null; privacyLevel: WhoLevel; requiresApproval?: boolean },
  level: WhoLevel | null,
): WhoPatch & { audience: "members_only" } {
  return { ...whoPatch(saved, whoOf("members_only", level ?? saved.privacyLevel)), audience: "members_only" };
}

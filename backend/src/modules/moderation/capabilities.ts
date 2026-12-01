import type { FlagStatus } from "../../data/moderation.ts";
import type { z } from "zod";
import type {
  BannedWordCapabilitiesSchema,
  FlagCapabilitiesSchema,
} from "../../schemas/moderation.ts";

/**
 * WHAT MAY THIS VIEWER DO TO THIS FLAG? — decided once, here.
 *
 * D11 / §1.9 mechanism 3, in the same shape `modules/content/capabilities.ts`
 * uses: a pure function of already-loaded facts, called by BOTH the route
 * guard and the serializer, so a button the queue draws and an operation the
 * API permits cannot diverge.
 *
 * The three verdicts share one predicate and that is not an oversight — it is
 * the answer to "why are these three routes and not one PATCH". They are
 * separate because each has its own EFFECT, its own audit line and its own
 * notification (D10c); they are permitted together because moderating is one
 * permission. If one of them ever needs a different rule — a group that lets
 * moderators dismiss but only admins delete, say — it becomes visible as a
 * change to this file rather than as a fourth spelling of `canModerate` in a
 * handler.
 */

type FlagCapabilities = z.infer<typeof FlagCapabilitiesSchema>;
type BannedWordCapabilities = z.infer<typeof BannedWordCapabilitiesSchema>;

export interface FlagSubject {
  /** The Postgres label. A case that is not `pending` is closed. */
  status: FlagStatus;
}

export interface ModerationViewer {
  /** `canModerate(access)` — group admin, moderator, or parent admin. */
  canModerate: boolean;
}

/**
 * A CLOSED CASE STAYS CLOSED, and this is where that is stated.
 *
 * The legacy `reviewFlag` had no status guard, so a resolved flag could be
 * reviewed again — re-notifying the author and overwriting the record of who
 * closed the case. The routes now refuse that with `409 conflict`, from a
 * conditional UPDATE rather than a read-then-check, and these three booleans
 * are the same fact told to the client in advance.
 */
export function flagCapabilities(
  flag: FlagSubject,
  viewer: ModerationViewer,
): FlagCapabilities {
  const open = viewer.canModerate && flag.status === "pending";
  return { dismiss: open, hidePost: open, deletePost: open };
}

/**
 * §2.11 #111 gives all three wordlist verbs to `mod`.
 *
 * THE LEGACY ROUTES DISAGREED WITH THEMSELVES: `GET .../moderation/words`
 * required a moderator while POST and DELETE required an ADMIN, and no reason
 * for the asymmetry was ever written down. The standing rule covers exactly
 * that case — do not reproduce behaviour whose purpose is unclear — so the
 * spec is followed. It IS a real widening of who may edit the list, and the
 * reason that is acceptable: the wordlist is advisory (it flags or holds a
 * post, it deletes nothing) and every moderator can already hide and delete
 * posts outright.
 */
export function bannedWordCapabilities(
  viewer: ModerationViewer,
): BannedWordCapabilities {
  return { delete: viewer.canModerate };
}

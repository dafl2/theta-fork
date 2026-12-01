import { z } from "zod";
import { AuthenticatedSessionSchema } from "./auth.ts";
import { GroupInviteLinkRegistrationBodySchema } from "./invites.ts";

/**
 * `POST /events/{id}/signups` — the anonymous sign-up form on a public event
 * with open sign-up (OSO-785). The open-link signup's fields, and NO PASSWORD
 * for that form's reason (`GroupInviteLinkRegistrationBody`): the address is
 * not proved until the mail is opened. `joinGroup` is "Bliv også medlem af
 * <gruppe>" — honoured only where the event has a `signupGroup`.
 */
export const EventSignupBodySchema = GroupInviteLinkRegistrationBodySchema.extend({
  joinGroup: z.boolean().optional(),
  /**
   * On an invite-only event: the note that goes with the attendance request
   * the redeem makes when the address is not on the invite list. Ignored when
   * it is, and on every other event.
   */
  note: z.string().trim().max(500).nullish(),
}).meta({ id: "EventSignupBody" });

/**
 * `POST /event-signups/redeem`: the new session, and how the sign-up went.
 * `closed` = open sign-up was no longer in force, so nothing was recorded;
 * `failed` = something unexpected went wrong (reported); land on the event.
 * `redirect` is where to land — the event with its banner, or the feed.
 */
export const EventSignupSessionSchema = AuthenticatedSessionSchema.extend({
  /**
   * An invite-only event whose list does not name the address lands as an
   * attendance request: `requestPending: true`, and `outcome` is `failed` —
   * "land on the event, which shows what was recorded" — because the enum is
   * not widened for clients that switch on it (the page itself shows the
   * pending request).
   */
  outcome: z.enum(["going", "interested", "closed", "failed"]),
  /** True when the sign-up became an attendance request awaiting the organisers. */
  requestPending: z.boolean(),
  redirect: z.string(),
}).meta({ id: "EventSignupSession" });

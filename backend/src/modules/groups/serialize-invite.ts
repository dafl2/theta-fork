import type { authRepo } from "../../data/index.ts";
import type { UserSummary } from "../../schemas/user.ts";
import type { GroupInviteLink, Invite } from "../../schemas/invites.ts";

/**
 * THE /api/v1 INVITATION — spec §2.5
 *
 * ONE RULE, AND IT IS THE WHOLE FILE: NO TOKEN, NO URL, EVER.
 *
 * The legacy list serializer took an `inviteUrl` and the legacy route computed
 * one per row — `inviteTokenFor(id)` is a pure function of the row's id (A9),
 * so every read of the invitation list handed its reader a working credential
 * for every outstanding invitation in the group. This function has no
 * parameter that could carry one, which is the cheapest way to make sure it
 * never grows one back. `POST /invites/{id}/link` mints exactly one, for
 * exactly one invitation, when an admin clicks "copy link".
 */
export function serializeInvite(
  row: authRepo.PendingInvite & { invitedById?: number | null },
  groupId: number,
  people: {
    /** The account the invited ADDRESS belongs to, when it belongs to one. */
    user: UserSummary | null;
    invitedBy: UserSummary | null;
  },
): Invite {
  return {
    id: row.id,
    groupId,
    /**
     * REDACTED WHENEVER THE INVITATION NAMES AN ACCOUNT — see the note on
     * `InviteSchema.email`. An invitation may now be created from a PERSON
     * (`CreateInviteBody.userId`) picked out of the shared-group search, and
     * echoing the address that resolves to would make every group an admin
     * runs an address book for everybody they share any group with. The rule
     * is keyed on `user_id` and not on how the invitation was created, so the
     * same field cannot be a secret on one road and a disclosure on another.
     */
    email: row.userId == null ? row.email : null,
    user: people.user,
    invitedBy: people.invitedBy,
    createdAt: row.createdAt.toISOString(),
    // `updated_at` IS the last-sent time: the resend route bumps it and
    // nothing else writes this row after creation. That is also the resend
    // cooldown's only state — see the route.
    lastSentAt: row.updatedAt.toISOString(),
  };
}

/**
 * The OPEN link, same rule: no token and no URL, and no parameter that could
 * carry one. `POST /invite-links/{id}/link` is the only door.
 *
 * Here it matters more than it does above. An invitation's token is spent the
 * moment it is used; this one is not, so a copy of it in a log or a screenshot
 * is a standing door into the group until somebody revokes the link.
 */
export function serializeGroupInviteLink(
  row: authRepo.GroupInviteLinkRow,
  createdBy: UserSummary | null,
  /** OSO-1495: the parents the link also opens (`parentChain`). */
  alsoJoins: GroupInviteLink["alsoJoins"],
): GroupInviteLink {
  return {
    id: row.id,
    groupId: row.groupId,
    createdBy,
    createdAt: row.createdAt.toISOString(),
    joinCount: row.joinCount,
    alsoJoins,
  };
}

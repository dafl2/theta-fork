import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { hashToken } from "../../auth/tokens.ts";
import { isKnownKeyId } from "../../crypto/keys.ts";
import { personalInvitesRepo, usersRepo, type DataContext } from "../../data/index.ts";
import { AUTHENTICATED, defineRoute, PUBLIC } from "../../http/define-route.ts";
import { ok } from "../../http/envelope.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import { personalInviteLinkUrl } from "../../modules/auth/links.ts";
import {
  expandInviteToken,
  personalInviteLinkTokenFor,
  placeholderInviteLinkHash,
  shortInviteToken,
} from "../../modules/auth/tokens.ts";
import { groupSummary } from "../../modules/groups/serialize.ts";
import { buildGroupLinkActivationEmail, buildGroupLinkExistingUserEmail } from "../../modules/mail/index.ts";
import { SQUARE_VARIANT_2X } from "../../modules/media/variants.ts";
import { mediaUrlV1VariantOrNull } from "../../modules/media/sign-url.ts";
import { publicTierSet } from "../../modules/media/tier.ts";
import {
  CreatePersonalInviteLinkBodySchema,
  GroupInviteLinkRegistrationBodySchema,
  InviteLinkSchema,
  PersonalInviteLinkSchema,
  PublicPersonalInviteLinkSchema,
  UpdatePersonalInviteLinkBodySchema,
} from "../../schemas/invites.ts";
import groupMessages from "../../messages/groups.ts";
import { signUpThroughLink } from "./invite-links.ts";

/**
 * PERSONAL INVITATION LINKS — OSO-454, spec 2026-10-09 §3.
 *
 * A member's own link onto Theta. `invite-links.ts` is the group's link, and
 * this file borrows the two things that make that one safe rather than
 * re-deriving them: the derived token (re-mintable, hashed at rest, revoked by
 * a stamp) and the whole signup — `signUpThroughLink`, which answers `202` for
 * every outcome, creates the account INACTIVE with no password and lets the
 * activation mail be the proof of the address. Read that file's header.
 *
 * What is different, and why:
 *
 * 1. IT GRANTS NOTHING. The recommended groups are a suggestion: the newcomer
 *    joins a public one or applies to a closed or Skjult one through the
 *    ordinary `PUT /groups/{ref}/membership`. So the signup writes no
 *    membership at all — only who invited them (`users.invited_by_id`,
 *    `invite_link_id`) — and activation flips nothing but the account.
 *
 * 2. THE CREATOR IS ON THE PAGE, SO THE READ IS NARROW ABOUT THEM: a name and a
 *    face (`Inviter`), not even an id. Everything else on it is a group's shell.
 *
 * 3. THE LINK DIES WITH ITS CREATOR'S RIGHT TO INVITE. Deactivated, "Kan
 *    invitere" switched off on /admin, or an account that can no longer sign
 *    in: all of it is inside `app_personal_invite_link_by_token_hash`
 *    (drizzle/0087), the one lookup every token route below performs.
 *
 * The creator's routes live under `/me/` because the links are nobody else's:
 * there is no reading, sharing or deactivating another member's link, and a
 * link that is not yours is the same `404` as one that does not exist.
 */

const LinkParams = z.object({ id: z.coerce.number().int().positive() });
/** Not shape-checked, for the reason `invites.ts` gives: a 400 would be a hint. */
const TokenParams = z.object({ token: z.string().min(1).max(512) });

export async function personalInviteLinkRoutes(app: FastifyInstance): Promise<void> {
  /* the creator's side */

  defineRoute(app, {
    method: "GET",
    url: "/me/invite-links",
    visibility: AUTHENTICATED,
    summary: "Mine invitationslinks til Theta.",
    description:
      "The viewer's LIVE personal links, newest first — a deactivated one is " +
      "gone from the list. NO URL AND NO TOKEN (A9): ask " +
      "`POST /me/invite-links/{id}/link`. `signupCount` counts activated " +
      "accounts, not submitted forms.",
    response: { data: z.array(PersonalInviteLinkSchema) },
    handler: async (request) => {
      const viewer = request.optionalUser();
      if (!viewer) throw new Problem("unauthenticated");
      const rows = await request.data((ctx) => personalInvitesRepo.listMyLinks(ctx, viewer.id));
      return ok(rows.map(serializeLink));
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/me/invite-links",
    visibility: AUTHENTICATED,
    status: 201,
    summary: "Lav et invitationslink til Theta.",
    description:
      "Every member may, as many as they like (spec §3.2), unless a Theta " +
      "admin has switched their \"Kan invitere\" off — then `403`. `groupIds` " +
      "are the groups it recommends, fixed for its life: each must be a group " +
      "the viewer is an ACTIVE member of, Skjult ones included, or the whole " +
      "request is `422` on `groupIds`. Recommending grants nothing. The URL " +
      "is NOT in this response; ask `POST /me/invite-links/{id}/link`.",
    schema: { body: CreatePersonalInviteLinkBodySchema },
    response: { data: PersonalInviteLinkSchema },
    handler: async (request) => {
      const viewer = request.optionalUser();
      if (!viewer) throw new Problem("unauthenticated");
      const groupIds = [...new Set(request.body.groupIds)];
      const label = request.body.label || null;

      const link = await request.data(async (ctx) => {
        await requireCanInvite(ctx, viewer.id);
        const mine = new Set(await personalInvitesRepo.activeGroupIdsOf(ctx, viewer.id, groupIds));
        if (groupIds.some((id) => !mine.has(id))) {
          throw new Problem("validationFailed", {
            fields: [
              {
                path: "groupIds",
                code: "validationFailed",
                message: t(groupMessages).recommendOwnGroupsOnly,
              },
            ],
          });
        }
        // OSO-1452 (D9): the newcomer could never join a members-only
        // sub-group, so it is not recommended to them.
        if ((await personalInvitesRepo.membersOnlyGroupIds(ctx, groupIds)).length > 0) {
          throw new Problem("validationFailed", {
            fields: [
              {
                path: "groupIds",
                code: "validationFailed",
                message: t(groupMessages).personalLinkMembersOnly,
              },
            ],
          });
        }

        const created = await personalInvitesRepo.createLink(ctx, {
          createdById: viewer.id,
          label,
          groupIds,
          notifySignups: request.body.notifySignups,
          placeholderHash: placeholderInviteLinkHash(),
        });
        // The token is a function of the id, so the row has to exist first.
        await personalInvitesRepo.setTokenHash(
          ctx,
          created.id,
          hashToken(personalInviteLinkTokenFor(created.id)),
        );
        const row = (await personalInvitesRepo.listMyLinks(ctx, viewer.id)).find(
          (r) => r.id === created.id,
        );
        if (!row) throw new Problem("internalError");
        return serializeLink(row);
      });

      return ok(link);
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/me/invite-links/:id/link",
    visibility: AUTHENTICATED,
    summary: "Hent linkets URL.",
    description:
      "The one place a personal link's token leaves the server — " +
      "`POST /invite-links/{id}/link`'s twin, for the same reason: it is " +
      "re-derivable, and a standing credential belongs in no read. `404` for " +
      "a link that is not the viewer's or is deactivated; `403` while the " +
      "viewer may not invite (the link would not work).",
    schema: { params: LinkParams },
    response: { data: InviteLinkSchema },
    handler: async (request) => {
      const viewer = request.optionalUser();
      if (!viewer) throw new Problem("unauthenticated");
      const url = await request.data(async (ctx) => {
        const link = await personalInvitesRepo.findOwnLiveLink(ctx, viewer.id, request.params.id);
        if (!link) throw new Problem("notFound");
        await requireCanInvite(ctx, viewer.id);
        return { url: personalInviteLinkUrl(await liveToken(ctx, link)) };
      });
      return ok(url);
    },
  });

  defineRoute(app, {
    method: "PATCH",
    url: "/me/invite-links/:id",
    visibility: AUTHENTICATED,
    summary: "Skift besked ved tilmelding for et link.",
    description:
      "Switches `notifySignups`: whether somebody who joins through this link " +
      "tells the viewer. The only thing about a link that can change (group " +
      "and label are fixed, so any other field is `422`). Answers the updated " +
      "link. Allowed whatever \"Kan invitere\" says, like `DELETE`: turning " +
      "notifications off on a link you already have is no use of the right to " +
      "invite, and it must not be a reason to be stuck with them. A link that " +
      "is not the viewer's, or is deactivated, is `404`.",
    schema: { params: LinkParams, body: UpdatePersonalInviteLinkBodySchema },
    response: { data: PersonalInviteLinkSchema },
    handler: async (request) => {
      const viewer = request.optionalUser();
      if (!viewer) throw new Problem("unauthenticated");
      const link = await request.data(async (ctx) => {
        const changed = await personalInvitesRepo.setNotifySignups(
          ctx,
          viewer.id,
          request.params.id,
          request.body.notifySignups,
        );
        if (!changed) throw new Problem("notFound");
        const row = (await personalInvitesRepo.listMyLinks(ctx, viewer.id)).find(
          (r) => r.id === changed.id,
        );
        if (!row) throw new Problem("internalError");
        return serializeLink(row);
      });
      return ok(link);
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/me/invite-links/:id",
    visibility: AUTHENTICATED,
    summary: "Deaktivér linket.",
    description:
      "204. A STAMP, NOT A DELETE: the row is what the accounts it brought in " +
      "point at, and they keep their accounts — deactivating closes the door, " +
      "nothing else. Allowed whatever \"Kan invitere\" says. A link that is not " +
      "the viewer's, or is already deactivated, is `404`.",
    schema: { params: LinkParams },
    response: { noContent: true },
    handler: async (request) => {
      const viewer = request.optionalUser();
      if (!viewer) throw new Problem("unauthenticated");
      await request.data(async (ctx) => {
        if (!(await personalInvitesRepo.revokeLink(ctx, viewer.id, request.params.id))) {
          throw new Problem("notFound");
        }
      });
    },
  });

  /* the holder's side */

  defineRoute(app, {
    method: "GET",
    url: "/personal-invite-links/token/:token",
    /**
     * PUBLIC, like the group link's read: following it before you have an
     * account is the feature. Signed in, it answers the same document — the
     * page then offers Bliv medlem / Ansøg per group, and nothing is recorded.
     */
    visibility: PUBLIC,
    summary: "Se hvem der inviterer, og hvilke grupper de anbefaler.",
    description:
      "The inviter's name and avatar — no id, nothing else about them — and " +
      "the recommended groups' shells: name, cover, privacy level. A group " +
      "deleted since, or one the inviter has left, is left out. A " +
      "deactivated link, one whose creator may no longer invite, and one " +
      "that never existed are the SAME `404`.",
    schema: { params: TokenParams },
    response: { data: PublicPersonalInviteLinkSchema },
    handler: async (request) => {
      const preview = await request.data(async (ctx) => {
        const target = await personalInvitesRepo.findLiveLinkByTokenHash(
          ctx,
          hashToken(expandInviteToken("personal-invite-link", request.params.token)),
        );
        return target ? linkPreview(ctx, target.linkId, target.creatorId) : null;
      });
      if (!preview?.inviter) throw new Problem("notFound");
      return ok({ inviter: preview.inviter, groups: preview.groups });
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/personal-invite-links/token/:token/registrations",
    unverified: "allowed",
    visibility: PUBLIC,
    status: 202,
    summary: "Opret konto via et personligt invitationslink.",
    description:
      "`POST /invite-links/token/{token}/registrations`, through a personal " +
      "link: 202 AND AN EMPTY BODY for a new address and a taken one alike, " +
      "the same rate limit, no password taken. The account is created " +
      "INACTIVE and in NO group, remembering who invited it; the activation " +
      "mail sets the password, and only then is the inviter notified. A dead " +
      "link is `404`.",
    schema: { params: TokenParams, body: GroupInviteLinkRegistrationBodySchema },
    response: { data: z.null() },
    handler: async (request) => {
      await signUpThroughLink(request, expandInviteToken("personal-invite-link", request.params.token), {
        find: async (ctx, hash) => {
          const target = await personalInvitesRepo.findLiveLinkByTokenHash(ctx, hash);
          if (!target) return null;
          const inviter = (await usersRepo.userSummariesByIds(ctx, [target.creatorId])).get(
            target.creatorId,
          );
          return inviter ? { ...target, inviterName: inviter.name ?? "" } : null;
        },
        newUser: (target) => ({ invitedById: target.creatorId, inviteLinkId: target.linkId }),
        existingUserMail: (target, to) =>
          buildGroupLinkExistingUserEmail({
            to,
            inviterName: target.inviterName,
            url: personalInviteLinkUrl(request.params.token),
          }),
        activationMail: (target, to, url) =>
          buildGroupLinkActivationEmail({ to, inviterName: target.inviterName, url }),
      });
      return ok(null);
    },
  });
}

// Shared

/**
 * Who invited, and the groups the link recommends NOW, as a holder may see
 * them. Shared with the welcome screen (OSO-974), which shows a newcomer the
 * link they came through.
 */
export async function linkPreview(ctx: DataContext, linkId: number, creatorId: number) {
  const [people, groups] = await Promise.all([
    usersRepo.userSummariesByIds(ctx, [creatorId]),
    personalInvitesRepo.recommendedGroups(ctx, linkId),
  ]);
  const creator = people.get(creatorId);
  /**
   * The cover's tier is the shell rule's, decided by `publicTierSet` — never
   * restated from `privacyLevel` (see `coverIsPublic` in groups.ts).
   */
  const publicCovers = await publicTierSet(ctx, groups.map((g) => g.coverImageId));
  return {
    inviter: creator ? { name: creator.name ?? "", avatar: creator.avatar } : null,
    groups: groups.map((g) => ({
      ...groupSummary(g),
      privacyLevel: g.privacyLevel,
      // The cover's square (OSO-1429): both clients draw it as a 40 px tile.
      coverImageUrl: mediaUrlV1VariantOrNull(
        g.coverImageId,
        SQUARE_VARIANT_2X,
        g.coverImageId != null && publicCovers.has(g.coverImageId),
      ),
    })),
  };
}

function serializeLink(row: personalInvitesRepo.MyInviteLinkRow) {
  return {
    id: row.id,
    label: row.label,
    groups: row.groups.map(groupSummary),
    signupCount: row.signupCount,
    notifySignups: row.notifySignups,
    createdAt: row.createdAt.toISOString(),
  };
}

/** The kill switch, as a refusal the client can show. */
async function requireCanInvite(ctx: DataContext, userId: number): Promise<void> {
  const me = await personalInvitesRepo.invitationOf(ctx, userId);
  if (!me?.canInvite) {
    throw new Problem("forbidden", { message: t(groupMessages).cannotInvite });
  }
}

/** `liveLinkToken`'s twin (invite-links.ts): survives a key rotation. */
async function liveToken(ctx: DataContext, link: { id: number; tokenKeyId: string }): Promise<string> {
  if (isKnownKeyId(link.tokenKeyId)) {
    const derived = personalInviteLinkTokenFor(link.id, link.tokenKeyId);
    if (hashToken(derived) === (await personalInvitesRepo.tokenHash(ctx, link.id))) {
      return shortInviteToken(link.id, derived);
    }
  }
  const token = personalInviteLinkTokenFor(link.id);
  await personalInvitesRepo.setTokenHash(ctx, link.id, hashToken(token));
  return shortInviteToken(link.id, token);
}

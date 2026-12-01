import type { FastifyInstance } from "fastify";
import { personalInvitesRepo } from "../../data/index.ts";
import { AUTHENTICATED, defineRoute } from "../../http/define-route.ts";
import { ok } from "../../http/envelope.ts";
import { Problem } from "../../http/problems.ts";
import { WelcomeSchema } from "../../schemas/invites.ts";
import { linkPreview } from "./personal-invite-links.ts";

/**
 * THE WELCOME SCREEN — OSO-974, spec 2026-10-09 §2.
 *
 * WHO SEES IT is `Me.welcome` (`invitationOf` in data/personal-invites.ts):
 * a new account, never shown it, in no group. WHAT IT SHOWS is below: the
 * inviter and the groups their link recommends, read the way the link's own
 * page read them. Shown ONCE across both clients, because the client that
 * shows it stamps it here.
 */
export async function welcomeRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "GET",
    url: "/me/welcome",
    visibility: AUTHENTICATED,
    summary: "Velkomstskærmens indhold.",
    description:
      "Who invited the viewer and the groups their personal link recommends " +
      "— left out as on the link's page: a group deleted since, or one the " +
      "inviter has left. A link deactivated SINCE the viewer came through it " +
      "still shows: it is the door they already used, not one being offered. " +
      "`{inviter: null, groups: []}` for an account that did not come through " +
      "a personal link. Answers whatever `Me.welcome` says, so a screen that " +
      "is already up keeps its content after a join.",
    response: { data: WelcomeSchema },
    handler: async (request) => {
      const viewer = request.optionalUser();
      if (!viewer) throw new Problem("unauthenticated");
      const welcome = await request.data(async (ctx) => {
        const me = await personalInvitesRepo.invitationOf(ctx, viewer.id);
        if (me?.inviteLinkId == null || me.invitedById == null) return { inviter: null, groups: [] };
        return linkPreview(ctx, me.inviteLinkId, me.invitedById);
      });
      return ok(welcome);
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/me/welcome/seen",
    unverified: "allowed",
    visibility: AUTHENTICATED,
    summary: "Velkomstskærmen er vist.",
    description:
      "204. Stamps the account as welcomed, so `Me.welcome` is false from now " +
      "on, on every client. Idempotent.",
    response: { noContent: true },
    handler: async (request) => {
      const viewer = request.optionalUser();
      if (!viewer) throw new Problem("unauthenticated");
      await request.data((ctx) => personalInvitesRepo.markWelcomed(ctx, viewer.id));
    },
  });
}

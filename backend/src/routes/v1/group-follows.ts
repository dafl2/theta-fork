import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { groupFollowsRepo } from "../../data/index.ts";
import { defineRoute, groupVisible } from "../../http/define-route.ts";
import { requireGroupScope } from "../../http/group-scope.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import groupMessages from "../../messages/groups.ts";

/**
 * FØLG — OSO-1524 (grilled with Niels 17 Nov 2026).
 *
 * Anybody signed in may follow a PUBLIC group they are not a member of. The
 * group's posts then come into their home feed (with a small "Følger" on the
 * card), and that is all: no notifications of any kind, no writing (a
 * follower is a non-member, and `canParticipate` is membership), and only
 * this group, not its sub-groups. Nobody can see who follows a group or how
 * many do, not even its admins: there is no read of anybody else's follow.
 * Joining ends the follow; the group turning private, hidden or members-only
 * removes every follow of it (drizzle/0153's triggers).
 *
 * `group:content`: a follower reads nothing a non-member of a public group
 * cannot already read.
 */

const RefParams = z.object({
  ref: z.string().min(1).meta({ description: "Group id or slug" }),
});

const FollowVisitBodySchema = z
  .strictObject({
    /** `true` stamps "now": the follower's own unread count starts again. */
    hasVisited: z.literal(true),
  })
  .meta({ id: "UpdateGroupFollow" });

export async function groupFollowRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "PUT",
    url: "/groups/:ref/follow",
    visibility: groupVisible,
    summary: "Følg en offentlig gruppe.",
    description:
      "OSO-1524. 204, idempotent. Public groups only (a members-only " +
      "sub-group is not public to everyone): otherwise `422`. A member gets " +
      "`409 conflict`: they already get everything. Feed only, never a " +
      "notification; the group's posts come into `GET /feed`.",
    schema: { params: RefParams },
    response: { noContent: true },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      const isPublic = access.privacyLevel === "public_group" && (access.parentId == null || access.audience === "open");
      if (!isPublic) {
        throw new Problem("validationFailed", { message: t(groupMessages).followPublicOnly });
      }
      if (access.status === "active") {
        throw new Problem("conflict", { message: t(groupMessages).followMember });
      }
      // The rule again, in the write itself: the check above may be stale by now.
      const outcome = await request.data((ctx) => groupFollowsRepo.follow(ctx, access.groupId, user.id));
      if (outcome === "member") throw new Problem("conflict", { message: t(groupMessages).followMember });
      if (outcome === "notPublic") {
        throw new Problem("validationFailed", { message: t(groupMessages).followPublicOnly });
      }
    },
  });

  defineRoute(app, {
    method: "PATCH",
    url: "/groups/:ref/follow",
    visibility: groupVisible,
    summary: "Jeg har set gruppen, som jeg følger.",
    description:
      "OSO-1524. `hasVisited: true` clears the follower's own unread count " +
      "(`Group.unreadCount`), as the membership's PATCH does for a member. " +
      "204; `404` when the viewer does not follow the group.",
    schema: { params: RefParams, body: FollowVisitBodySchema },
    response: { noContent: true },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      const found = await request.data((ctx) => groupFollowsRepo.markVisited(ctx, access.groupId, user.id));
      if (!found) throw new Problem("notFound");
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/groups/:ref/follow",
    // OSO-1577: stepping back stays open to an unverified account, as leaving does.
    unverified: "allowed",
    visibility: groupVisible,
    summary: "Stop med at følge gruppen.",
    description: "OSO-1524. 204, idempotent.",
    schema: { params: RefParams },
    response: { noContent: true },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      await request.data((ctx) => groupFollowsRepo.unfollow(ctx, access.groupId, user.id));
    },
  });
}

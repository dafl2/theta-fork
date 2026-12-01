import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { groupChatRepo } from "../../data/index.ts";
import type { GroupAccessRow } from "../../data/groups.ts";
import { defineRoute, groupExists, groupVisible } from "../../http/define-route.ts";
import { ok } from "../../http/envelope.ts";
import { requireGroupScope } from "../../http/group-scope.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import groupMessages from "../../messages/groups.ts";
import { canAdminister } from "../../modules/groups/access.ts";
import { GroupChatSchema } from "../../schemas/group-chat.ts";

/**
 * A GROUP'S OWN CHAT — OSO-1016. One conversation per group, its seats the
 * group's active members (a trigger on `memberships` keeps them so, drizzle/0097).
 * Any group's admin turns it on from the Faner page; it is not turned off again.
 * Seeding it from Messenger is an experiment of its own (experiments/messenger-import).
 *
 * AN ADMIN WHO IS A MEMBER. An inherited parent-group admin administers the
 * group without a membership, so without a seat in the chat they would create.
 */
function canCreate(access: GroupAccessRow): boolean {
  return canAdminister(access) && access.status === "active";
}

const RefParams = z.object({ ref: z.string().min(1).meta({ description: "Group id or slug" }) });

export async function groupChatRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/chat",
    visibility: groupVisible,
    summary: "Gruppens egen chat.",
    description:
      "The chat's conversation id when it exists and the viewer has a seat in " +
      "it (every active member does), and whether the viewer may turn it on.",
    schema: { params: RefParams },
    response: { data: GroupChatSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      const admin = request.optionalUser() != null && canCreate(access);
      return ok(
        await request.data(async (ctx) => {
          const chat = await groupChatRepo.groupChatFor(ctx, access.groupId);
          return { conversationId: chat?.id ?? null, can: { create: admin && chat == null } };
        }),
      );
    },
  });

  defineRoute(app, {
    method: "PUT",
    url: "/groups/:ref/chat",
    visibility: groupExists,
    summary: "Slå gruppens chat til.",
    description:
      "Group admins who are members. Seats every active member; from then on " +
      "a trigger on `memberships` keeps the seats equal to the members. " +
      "Idempotent — a second call answers the chat that exists. There is no " +
      "way to turn it off.",
    schema: { params: RefParams },
    response: { data: GroupChatSchema },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      if (!canCreate(access)) {
        throw new Problem("forbidden", { message: t(groupMessages).onlyAdminsGroupChat });
      }
      return ok(
        await request.data(async (ctx) => ({
          conversationId: await groupChatRepo.createGroupChat(ctx, access.groupId),
          can: { create: false },
        })),
      );
    },
  });
}

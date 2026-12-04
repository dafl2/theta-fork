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
 * Any group's admin turns it on from the Gruppechat page, and may delete it
 * again there (OSO-1693). Seeding it from Messenger is an experiment of its own (experiments/messenger-import).
 *
 * AN ADMIN WHO IS A MEMBER. An inherited parent-group admin administers the
 * group without a membership, so without a seat in the chat they would create
 * or delete.
 */
function canCreate(access: GroupAccessRow): boolean {
  return canAdminister(access) && access.status === "active";
}

const RefParams = z.object({ ref: z.string().min(1).meta({ description: "Group id or slug" }) });
/** `?count=true`: the delete's warning asks for the count, and only it; the Chat tab's read stays one lookup. */
const ChatQuery = z.object({ count: z.enum(["true", "false"]).optional() });

export async function groupChatRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/chat",
    visibility: groupVisible,
    summary: "Gruppens egen chat.",
    description:
      "The chat's conversation id when it exists and the viewer has a seat in " +
      "it (every active member does), whether the viewer may turn it on, and " +
      "with `?count=true`, for an admin who may delete it, how many messages it holds.",
    schema: { params: RefParams, querystring: ChatQuery },
    response: { data: GroupChatSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      const admin = request.optionalUser() != null && canCreate(access);
      const count = (request.query as z.infer<typeof ChatQuery>).count === "true";
      return ok(
        await request.data(async (ctx) => {
          const chat = await groupChatRepo.groupChatFor(ctx, access.groupId);
          return {
            conversationId: chat?.id ?? null,
            // Admins only, and only when asked: a member has no use for it.
            messageCount: count && admin && chat ? await groupChatRepo.liveMessageCount(ctx, chat.id) : null,
            can: { create: admin && chat == null },
          };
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
      "Idempotent — a second call answers the chat that exists. " +
      "`DELETE` deletes it again.",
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
          messageCount: null,
          can: { create: false },
        })),
      );
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/groups/:ref/chat",
    visibility: groupExists,
    summary: "Slet gruppens chat.",
    description:
      "Group admins who are members (OSO-1693). Deletes the chat and every " +
      "message in it for every member; it can be turned on again as a new, " +
      "empty chat. Reports from it are kept. `409` while a call in it is " +
      "ringing or running. " +
      "Idempotent — with no chat it answers the same.",
    schema: { params: RefParams },
    response: { data: GroupChatSchema },
    handler: async (request) => {
      if (!request.optionalUser()) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      if (!canCreate(access)) {
        throw new Problem("forbidden", { message: t(groupMessages).onlyAdminsDeleteGroupChat });
      }
      const outcome = await request.data((ctx) => groupChatRepo.deleteGroupChat(ctx, access.groupId));
      if (outcome === "in_call") {
        throw new Problem("conflict", { message: t(groupMessages).groupChatInCall });
      }
      return ok({ conversationId: null, messageCount: null, can: { create: true } });
    },
  });
}

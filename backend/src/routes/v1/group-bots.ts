import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { botsRepo, botTracesRepo } from "../../data/index.ts";
import { serializeBotTrace } from "../../modules/llm-bot/serialize.ts";
import {
  defineRoute,
  groupExists,
  groupPeople,
  groupVisible,
} from "../../http/define-route.ts";
import { ok } from "../../http/envelope.ts";
import { requireGroupScope } from "../../http/group-scope.ts";
import { Problem } from "../../http/problems.ts";
import { canAdminister } from "../../modules/groups/access.ts";
import { requireGroupBotsEnabled } from "../../modules/bots/gate.ts";
import { createGroupBot } from "../../modules/bots/lifecycle.ts";
import { buildGroupBot } from "../../modules/bots/serialize.ts";
import {
  CreateGroupBotBodySchema,
  GroupBotSchema,
  GroupBotTraceSchema,
  UpdateGroupBotBodySchema,
} from "../../schemas/bots.ts";
import { t } from "../../lib/i18n.ts";
import groupMessages from "../../messages/groups.ts";

/**
 * ============================================================================
 * A GROUP'S BOT — configuration only
 * ============================================================================
 *
 * One bot per group (`group_bots_group_id_key`), created/edited/enabled/
 * disabled by that group's admins only. What the bot actually DOES —
 * answering a mention, replying in a DM — is `modules/llm-bot/` (a later
 * chunk); this file is purely the admin-facing lifecycle, and is fully
 * testable without any LLM involved: create a bot, see it as a member, see
 * it on this read.
 *
 * DISABLE/ENABLE ARE NAMED ACTIONS, not a generic `PATCH {enabled}` —
 * matching `group_invite_links`' explicit revoke over a generic patch, and
 * keeping "turn the bot off" a single unambiguous call a client can retry.
 */

const RefParams = z.object({
  ref: z.string().min(1).meta({ description: "Group id or slug" }),
});

export async function groupBotRoutes(app: FastifyInstance): Promise<void> {
  /* --------------------------------------------------------------- read */

  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/bot",
    visibility: groupVisible,
    summary: "Gruppens bot.",
    description:
      "Any viewer who may see the group's content gets `configured`, " +
      "`enabled`, the bot's `UserSummary` AND its `persona` — none of it is " +
      "a secret (OSO-677): the trace routes already quote the persona " +
      "verbatim in every transcript's system prompt, and the bot itself may " +
      "share its instructions when asked. `configured: false` and every " +
      "other field empty means the group has no bot yet — a state of the " +
      "group, not an error.",
    schema: { params: RefParams },
    response: { data: GroupBotSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      const bot = await request.data(async (ctx) => {
        await requireGroupBotsEnabled(ctx, access.groupId);
        return botsRepo.findGroupBot(ctx, access.groupId);
      });
      return ok(buildGroupBot(bot));
    },
  });

  /* ------------------------------------------------------------- create */

  defineRoute(app, {
    method: "POST",
    url: "/groups/:ref/bot",
    visibility: groupExists,
    status: 201,
    summary: "Opret gruppens bot.",
    description:
      "Group admins only. At most one bot per group — " +
      "`group_bots_group_id_key`. NO `Idempotency-Key`: a double-submit " +
      "loses the insert and is answered with the bot that won, exactly " +
      "`POST /groups/{ref}/invite-link`'s shape.",
    schema: { params: RefParams, body: CreateGroupBotBodySchema },
    response: { data: GroupBotSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      if (!canAdminister(access)) {
        throw new Problem("forbidden", {
          message: t(groupMessages).onlyAdminsCreateBot,
        });
      }

      const bot = await request.data(async (ctx) => {
        await requireGroupBotsEnabled(ctx, access.groupId);
        await createGroupBot(ctx, {
          groupId: access.groupId,
          name: request.body.name,
          personaText: request.body.persona,
          createdById: user.id,
        });
        // Either the row just written, or the one that beat it to the
        // index — see `POST /groups/{ref}/invite-link` for the same shape.
        const row = await botsRepo.findGroupBot(ctx, access.groupId);
        if (!row) throw new Problem("conflict");
        return row;
      });

      return ok(buildGroupBot(bot));
    },
  });

  /* -------------------------------------------------------------- edit */

  defineRoute(app, {
    method: "PATCH",
    url: "/groups/:ref/bot",
    visibility: groupExists,
    summary: "Redigér gruppens bot.",
    description: "Group admins only. `name` and/or `persona`, either or both.",
    schema: { params: RefParams, body: UpdateGroupBotBodySchema },
    response: { data: GroupBotSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      if (!canAdminister(access)) {
        throw new Problem("forbidden", {
          message: t(groupMessages).onlyAdminsEditBot,
        });
      }

      const bot = await request.data(async (ctx) => {
        await requireGroupBotsEnabled(ctx, access.groupId);
        const existing = await botsRepo.findGroupBot(ctx, access.groupId);
        if (!existing) throw new Problem("notFound");
        const patch: botsRepo.GroupBotPatch = {};
        const b = request.body;
        if (b.name !== undefined) patch.name = b.name;
        if (b.persona !== undefined) patch.personaText = b.persona;
        await botsRepo.updateGroupBot(ctx, access.groupId, existing.botUserId, patch);
        return botsRepo.findGroupBot(ctx, access.groupId);
      });

      return ok(buildGroupBot(bot));
    },
  });

  /* ------------------------------------------------------------- enable */

  defineRoute(app, {
    method: "POST",
    url: "/groups/:ref/bot/enable",
    visibility: groupExists,
    summary: "Slå gruppens bot til.",
    description:
      "Group admins only. A toggle, not a delete — persona and post/message " +
      "history are untouched either way.",
    schema: { params: RefParams },
    response: { data: GroupBotSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      if (!canAdminister(access)) {
        throw new Problem("forbidden", {
          message: t(groupMessages).onlyAdminsChangeBot,
        });
      }

      const bot = await request.data(async (ctx) => {
        await requireGroupBotsEnabled(ctx, access.groupId);
        const existing = await botsRepo.findGroupBot(ctx, access.groupId);
        if (!existing) throw new Problem("notFound");
        await botsRepo.setGroupBotEnabled(ctx, access.groupId, true);
        return botsRepo.findGroupBot(ctx, access.groupId);
      });

      return ok(buildGroupBot(bot));
    },
  });

  /* -------------------------------------------------------------- traces */

  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/bot/traces",
    /**
     * `people`, not `content` — OSO-695. A transcript carries tool results,
     * and `group_members` answers with the roster: the one read of a group's
     * people that would otherwise still be open signed out.
     */
    visibility: groupPeople,
    summary: "Botten seneste svar-forsøg, rå — et groft fejlfindingslog.",
    description:
      "The after-the-fact substitute for watching the bot 'think' live: this " +
      "platform has no real-time push mechanism (no SSE, no WebSocket, no " +
      "LISTEN/NOTIFY) and the bot-reply job runs in a separate worker " +
      "process, so streaming its tool calls to the browser as they happen is " +
      "a much bigger feature than this. THE GROUP'S RECENT ATTEMPTS, newest " +
      "first, capped at 50 — including attempts nobody has found the reply " +
      "for. FEED attempts only: a DM with the bot is that conversation's, " +
      "never the group's (drizzle/0064), and its transcript is served only " +
      "to the conversation's participants. The transcript behind one specific reply is " +
      "`GET /posts/{id}/bot/trace` / `GET /messages/{id}/bot/trace`. " +
      "Readable by any SIGNED-IN viewer who can see the group's content " +
      "(signed in because a transcript can list the group's members, " +
      "OSO-695), deliberately " +
      "and not just for a dev build: a member who can read the bot's answer " +
      "can read how it got there, which is the same AI-transparency call the " +
      "badge on every bot post comes from. The system prompt at the head of " +
      "each transcript — the bot's `persona` included — is served whole to " +
      "the same viewers (OSO-677). A transcript holds more than the " +
      "answer does (the prompt, tool arguments, intermediate reasoning), so " +
      "nothing may go into a persona or a tool result the group's members " +
      "are not allowed to read.",
    schema: { params: RefParams },
    response: { data: z.array(GroupBotTraceSchema) },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      const rows = await request.data(async (ctx) => {
        await requireGroupBotsEnabled(ctx, access.groupId);
        return botTracesRepo.listRecentBotTraces(ctx, access.groupId);
      });
      return ok(rows.map((row) => serializeBotTrace(row)));
    },
  });

  /* ------------------------------------------------------------ disable */

  defineRoute(app, {
    method: "POST",
    url: "/groups/:ref/bot/disable",
    visibility: groupExists,
    summary: "Slå gruppens bot fra.",
    description:
      "Group admins only. A toggle, not a delete — persona and post/message " +
      "history are untouched either way.",
    schema: { params: RefParams },
    response: { data: GroupBotSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      if (!canAdminister(access)) {
        throw new Problem("forbidden", {
          message: t(groupMessages).onlyAdminsChangeBot,
        });
      }

      const bot = await request.data(async (ctx) => {
        await requireGroupBotsEnabled(ctx, access.groupId);
        const existing = await botsRepo.findGroupBot(ctx, access.groupId);
        if (!existing) throw new Problem("notFound");
        await botsRepo.setGroupBotEnabled(ctx, access.groupId, false);
        return botsRepo.findGroupBot(ctx, access.groupId);
      });

      return ok(buildGroupBot(bot));
    },
  });
}

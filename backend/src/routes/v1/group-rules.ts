import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { groupRulesRepo } from "../../data/index.ts";
import {
  cursorFingerprint,
  decodeCursor,
  limitOf,
  pageInfo,
  paginationFields,
} from "../../http/cursor.ts";
import { defineRoute, groupExists } from "../../http/define-route.ts";
import { ok, okPage } from "../../http/envelope.ts";
import { requireGroupScope } from "../../http/group-scope.ts";
import { Problem } from "../../http/problems.ts";
import { canAdminister } from "../../modules/groups/access.ts";
import { serializeGroupRule } from "../../modules/groups/serialize.ts";
import {
  CreateGroupRuleBodySchema,
  GroupRuleSchema,
  MAX_GROUP_RULES,
  UpdateGroupRuleBodySchema,
} from "../../schemas/group-rules.ts";
import { t } from "../../lib/i18n.ts";
import groupMessages from "../../messages/groups.ts";

/**
 * GROUP RULES (OSO-648) — `/groups/{ref}/rules`
 *
 * Numbered, reorderable, citable: the list a moderator can point into when a
 * verdict removes content ("regel 3"), instead of the free-text
 * `groups.rulesText` blob nothing could point into. The verdict side lives in
 * ./moderation.ts (`ruleId` on the two removal verdicts); this file is the
 * list itself.
 *
 * READ IS THE SHELL RULE (`groupExists`), the same rule as the group document
 * that used to carry `rulesText`: rules are precisely what a prospective
 * member reads before applying, so hiding them behind membership would gut
 * them. A secret group's rules 404 with the group, byte-identically (D7).
 *
 * WRITES ARE THE GROUP'S ADMINS — rules are settings, drawn with the same
 * line as `PATCH /groups/{ref}`, and a moderator who may CITE a rule may not
 * rewrite the list they cite from. 403, not 404: every principal who reaches
 * the check can already see the list (§1.5).
 */

const RefParams = z.object({
  ref: z.string().min(1).meta({ description: "Group id or slug" }),
});
const RuleParams = RefParams.extend({
  id: z.coerce.number().int().positive(),
});

const adminOnly = () =>
  new Problem("forbidden", {
    message: t(groupMessages).onlyAdminsEditRules,
  });

export async function groupRuleRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/rules",
    visibility: groupExists,
    summary: "Gruppens nummererede regler, i rækkefølge.",
    description:
      "Cursor-paged on `(position ASC, id ASC)` — a fifteen-row list still " +
      "gets a cursor (D4). Readable by anyone who can see the group's shell: " +
      "rules are what a prospective member reads before applying. At most " +
      `${MAX_GROUP_RULES} rules per group.`,
    schema: {
      params: RefParams,
      querystring: z.strictObject({ ...paginationFields }),
    },
    response: { collection: GroupRuleSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      const limit = limitOf(request.query);
      const fingerprint = cursorFingerprint("groupRules", access.groupId);
      const after = request.query.cursor
        ? decodeCursor(request.query.cursor, fingerprint)
        : null;

      const result = await request.data((ctx) =>
        groupRulesRepo.listGroupRulesPage(ctx, access.groupId, { limit, after }),
      );

      return okPage(
        result.rows.map((row) => serializeGroupRule(row, access)),
        pageInfo({
          limit,
          hasMore: result.hasMore,
          fingerprint,
          last: result.last,
        }),
      );
    },
  });

  defineRoute(app, {
    method: "POST",
    url: "/groups/:ref/rules",
    visibility: groupExists,
    status: 201,
    summary: "Tilføj en regel nederst på listen.",
    description:
      `Admins only. The list caps at ${MAX_GROUP_RULES} — the ` +
      "`validationFailed` answer names `title` so a form knows where to hang " +
      "the message. No `Idempotency-Key` required: D13's list does not " +
      "include a rule, and a duplicate from a retry is visible and deletable " +
      "in the same editor that made it.",
    schema: { params: RefParams, body: CreateGroupRuleBodySchema },
    response: { data: GroupRuleSchema },
    handler: async (request, reply) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);

      const created = await request.data(async (ctx) => {
        if (!canAdminister(access)) throw adminOnly();
        // Serializes the cap check against the insert — two concurrent
        // appends must not both count 14 and land at 16/15.
        await groupRulesRepo.lockGroupRulesForWrite(ctx, access.groupId);
        const count = await groupRulesRepo.countGroupRules(ctx, access.groupId);
        if (count >= MAX_GROUP_RULES) {
          throw new Problem("validationFailed", {
            fields: [
              {
                path: "title",
                code: "validationFailed",
                message: t(groupMessages).tooManyRules(MAX_GROUP_RULES),
              },
            ],
          });
        }
        const row = await groupRulesRepo.insertGroupRule(ctx, access.groupId, {
          title: request.body.title,
          body: request.body.body?.trim() || null,
        });
        return serializeGroupRule(row, access);
      });

      void reply.header(
        "Location",
        `/api/v1/groups/${access.groupId}/rules/${created.id}`,
      );
      return ok(created);
    },
  });

  defineRoute(app, {
    method: "PATCH",
    url: "/groups/:ref/rules/:id",
    visibility: groupExists,
    summary: "Ret en regel — tekst, eller plads på listen.",
    description:
      "Admins only. §1.7: absent = untouched, `body: null` clears the body. " +
      "`position` MOVES the rule there and shifts the others — positions stay " +
      "dense 1..N, and a position past the end means last. Answers the " +
      "updated rule; the rest of the list is refetched by the client, whose " +
      "whole list this write just renumbered.",
    schema: { params: RuleParams, body: UpdateGroupRuleBodySchema },
    response: { data: GroupRuleSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      const body = request.body;

      const updated = await request.data(async (ctx) => {
        if (!canAdminister(access)) throw adminOnly();
        await groupRulesRepo.lockGroupRulesForWrite(ctx, access.groupId);
        let row = await groupRulesRepo.updateGroupRule(
          ctx,
          access.groupId,
          request.params.id,
          {
            ...(body.title !== undefined ? { title: body.title } : {}),
            ...(body.body !== undefined
              ? { body: body.body?.trim() || null }
              : {}),
          },
        );
        if (row && body.position !== undefined) {
          row = await groupRulesRepo.moveGroupRule(
            ctx,
            access.groupId,
            request.params.id,
            body.position,
          );
        }
        // A rule id from another group is the same 404 as one that never
        // existed — the repo scopes on `(group_id, id)`, like the wordlist.
        if (!row) throw new Problem("notFound");
        return serializeGroupRule(row, access);
      });

      return ok(updated);
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/groups/:ref/rules/:id",
    visibility: groupExists,
    summary: "Slet en regel; resten rykker op.",
    description:
      "Admins only. 204, no body. Flags that cited the rule keep their audit " +
      "row — the citation goes `null` (`ON DELETE SET NULL`), and the " +
      "notifications already sent keep the snapshot they carried.",
    schema: { params: RuleParams },
    response: { noContent: true },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);

      await request.data(async (ctx) => {
        if (!canAdminister(access)) throw adminOnly();
        await groupRulesRepo.lockGroupRulesForWrite(ctx, access.groupId);
        const removed = await groupRulesRepo.deleteGroupRule(
          ctx,
          access.groupId,
          request.params.id,
        );
        if (!removed) throw new Problem("notFound");
      });
    },
  });
}

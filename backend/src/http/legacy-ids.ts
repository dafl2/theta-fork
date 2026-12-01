import type { FastifyInstance, FastifyRequest } from "fastify";
import { ANONYMOUS, groupsRepo, legacyIdsRepo, withData } from "../data/index.ts";
import type { LegacyEntity } from "../data/legacy-ids.ts";

/**
 * OLD IDS IN A PATH, FOR THE TRANSITION ONLY (OSO-883) — REMOVED BY OSO-885,
 * NO EARLIER THAN 2026-11-01.
 *
 * drizzle/0076 rewrote every wire-visible key to a random fifteen-digit
 * number. A client that was running across the deploy still holds the old
 * ones — a screen left open, a push already on a phone, an app build that has
 * not fetched its update — and would get a 404 for a row that exists. This
 * maps such a path param to the row's id now, before validation, so the route
 * never knows.
 *
 * PATHS ONLY, and only the params below: a stale id in a BODY or a query is
 * not worth a second mechanism for a month. Web links made with old ids are a
 * separate, permanent matter — next-app redirects them through
 * `GET /legacy-ids` — so this can go once nothing hits it. Every hit is logged
 * (`legacyIdHit`) and reaches Loki; when that goes quiet, delete this file and
 * its one registration.
 */

/** `{segment}/:{param}` -> the table the param's id belongs to. */
const PARAM_ENTITIES: Record<string, LegacyEntity> = {
  "banned-words/:id": "moderation_words",
  "blocks/:userId": "users",
  "broadcasts/:id": "broadcasts",
  "conversations/:id": "conversations",
  "data-exports/:id": "data_exports",
  "dm-reports/:id": "dm_reports",
  "documents/:id": "documents",
  "events/:id": "events",
  "feedbacks/:id": "feedbacks",
  "flags/:id": "moderation_flags",
  "folders/:id": "document_folders",
  "groups/:ref": "groups",
  "media/:id": "uploads",
  "members/:userId": "users",
  "messages/:id": "messages",
  "notifications/:id": "notifications",
  "polls/:pollId": "polls",
  "posts/:id": "posts",
  "posts/:postId": "posts",
  "rules/:id": "group_rules",
  "sessions/:id": "sessions",
  "uploads/:id": "uploads",
  "users/:id": "users",
};

/** The remappable params of one route pattern, computed once per pattern. */
const byPattern = new Map<string, { param: string; entity: LegacyEntity }[]>();

function paramsOf(pattern: string): { param: string; entity: LegacyEntity }[] {
  let found = byPattern.get(pattern);
  if (found) return found;
  const segs = pattern.split("/");
  found = [];
  for (let i = 1; i < segs.length; i++) {
    const entity = PARAM_ENTITIES[`${segs[i - 1]}/${segs[i]}`];
    if (entity) found.push({ param: segs[i]!.slice(1), entity });
  }
  byPattern.set(pattern, found);
  return found;
}

export function installLegacyIdShim(app: FastifyInstance): void {
  app.addHook("preValidation", async (request: FastifyRequest) => {
    const pattern = request.routeOptions.url;
    if (!pattern) return;
    const params = request.params as Record<string, string> | undefined;
    if (!params) return;

    for (const { param, entity } of paramsOf(pattern)) {
      const raw = params[param];
      // At most 14 digits is an old id (LEGACY_ID_LIMIT); a current one never
      // reaches the database here.
      if (raw === undefined || !/^[0-9]{1,14}$/.test(raw)) continue;
      const newId = await withData(ANONYMOUS, (ctx) =>
        legacyIdsRepo.resolveLegacyId(ctx, entity, Number(raw)),
      );
      if (newId == null) continue;
      // A Skjult group opens by its random id, never by a guessable old one,
      // unless the caller is in it (OSO-932): left untranslated, the old
      // number 404s at the guard exactly like a number nothing ever had.
      if (
        entity === "groups" &&
        !(await request.data((ctx) => groupsRepo.isGroupListed(ctx, newId)))
      ) {
        continue;
      }
      params[param] = String(newId);
      request.log.info({ legacyIdHit: { entity, route: pattern } }, "legacy id in path");
    }
  });
}

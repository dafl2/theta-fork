import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { ANONYMOUS, connectedAppsRepo, interopRepo, withData } from "../../data/index.ts";
import type { ConnectedAppRow } from "../../data/interop.ts";
import { APP_TOKEN } from "../../http/define-route.ts";
import { Problem } from "../../http/problems.ts";
import { CardSchema } from "../../modules/interop/apps/card-schema.ts";
import { createAppComment, CreateAppCommentSchema } from "../../modules/interop/apps/comments.ts";
import { replaceAppCard } from "../../modules/interop/apps/cards.ts";
import { AppNotificationSchema, notifyFromApp } from "../../modules/interop/apps/notify.ts";
import { createAppPost, CreateAppPostSchema } from "../../modules/interop/apps/posts.ts";
import { AppReadQuerySchema, listAppComments, listAppGroupPosts } from "../../modules/interop/apps/reads.ts";
import { requireAppToken } from "../../modules/interop/oidc/app-token.ts";

/**
 * THE APP API — `/api/v1/app/*`, contracts §4. Registered only with
 * `THETA_INTEROP` on (src/routes/v1/index.ts), with the prefix `/app`.
 *
 * Who calls it: a connected app, with a client-credentials token (scope
 * `app`). The auth plugin resolves NO session on this prefix
 * (`isAppApiPath`), so a person's cookie or session token is worth nothing
 * here, and every route runs `requireAppToken` before its handler.
 *
 * What it answers: BARE JSON, exactly the shapes in the contract —
 * `{ id, url }`, `{ groups: [...] }` — not the `{data, meta}` envelope of the
 * rest of `/api/v1`, because the apps' contract is docs/contracts.md and not
 * this service's OpenAPI document (these routes are hidden from it). Errors
 * keep the surface's shape, `{ error: { code, message } }`, which is what the
 * contract asks for too. An invalid body is a `400 badRequest` with one
 * `fields` entry per problem (a 4th action, a 121-character title).
 *
 * What it may touch: only groups the app is installed in
 * (`connected_app_groups`); anything else is a 404.
 */

interface AppRouteDefinition {
  method: "GET" | "POST" | "PUT";
  url: string;
  summary: string;
  handler: (request: FastifyRequest, app: ConnectedAppRow, reply: FastifyReply) => Promise<unknown>;
}

/**
 * The one way an App API route is registered. It carries the `app`
 * visibility declaration `installRouteGuard` asks every route for, and the
 * guard that makes the declaration true: `requireAppToken`, then the app's
 * registry row (world-readable, drizzle/0113), handed to the handler.
 */
function appRoute(app: FastifyInstance, definition: AppRouteDefinition): void {
  app.route({
    method: definition.method,
    url: definition.url,
    config: { thetaVisibility: APP_TOKEN, thetaTier: "internal" },
    schema: { summary: definition.summary, hide: true },
    handler: async (request, reply) => {
      const principal = await requireAppToken(request);
      const row = await withData(ANONYMOUS, (ctx) => interopRepo.findConnectedAppById(ctx, principal.appId));
      if (!row || row.disabledAt != null) throw new Problem("unauthenticated");
      void reply.header("cache-control", "no-store");
      return definition.handler(request, row, reply);
    },
  });
}

/** Parse a body against `schema`, or a `400 badRequest` naming every bad field. */
function parseBody<S extends z.ZodType>(schema: S, body: unknown): z.infer<S> {
  const parsed = schema.safeParse(body ?? {});
  if (parsed.success) return parsed.data;
  const fields = parsed.error.issues.map((issue) => ({
    path: issue.path.map(String).join("."),
    code: "badRequest" as const,
    message: issue.message,
  }));
  throw new Problem("badRequest", {
    message: fields.map((f) => (f.path ? `${f.path}: ${f.message}` : f.message)).join(" "),
    fields,
  });
}

/** A post id from the path. Not an id is no such post: the same 404 as every other refusal. */
function postIdParam(id: string): number {
  if (!/^[1-9][0-9]{0,18}$/.test(id) || !Number.isSafeInteger(Number(id))) throw new Problem("notFound");
  return Number(id);
}

const CardBodySchema = z.object({ card: CardSchema });

export async function appApiRoutes(app: FastifyInstance): Promise<void> {
  appRoute(app, {
    method: "GET",
    url: "/groups",
    summary: "The groups the app is installed in.",
    handler: async (_request, row) => {
      const groups = await withData({ id: row.botUserId, isStaff: false }, (ctx) =>
        connectedAppsRepo.installedGroups(ctx, row.id),
      );
      return {
        groups: groups.map((g) => ({
          id: String(g.id),
          // The address the app posts with: the legacy slug where the group
          // has one (the registry's `installInGroups` names it so), else its id.
          slug: g.legacySlug ?? String(g.id),
          name: g.name,
          parentId: g.parentId == null ? null : String(g.parentId),
          baseLocation: g.baseLocation,
        })),
      };
    },
  });

  appRoute(app, {
    method: "POST",
    url: "/posts",
    summary: "Write a post in an installed group, as the app or as a consenting member.",
    handler: async (request, row, reply) => {
      const input = parseBody(CreateAppPostSchema, request.body);
      const post = await createAppPost(row, input);
      void reply.code(post.created ? 201 : 200);
      return { id: String(post.id), url: post.url };
    },
  });

  appRoute(app, {
    method: "GET",
    url: "/groups/:ref/posts",
    summary: "An installed group's posts, as one consenting member sees them.",
    handler: async (request, row) => {
      const { ref } = request.params as { ref: string };
      return listAppGroupPosts(row, ref, parseBody(AppReadQuerySchema, request.query));
    },
  });

  appRoute(app, {
    method: "GET",
    url: "/posts/:id/comments",
    summary: "A post's comments, as one consenting member of its group sees them.",
    handler: async (request, row) => {
      const { id } = request.params as { id: string };
      const query = parseBody(AppReadQuerySchema, request.query);
      return listAppComments(row, postIdParam(id), query);
    },
  });

  appRoute(app, {
    method: "POST",
    url: "/posts/:id/comments",
    summary: "Comment on a post or reply to a comment, as the app or as a consenting member.",
    handler: async (request, row, reply) => {
      const { id } = request.params as { id: string };
      const input = parseBody(CreateAppCommentSchema, request.body);
      const comment = await createAppComment(row, postIdParam(id), input);
      void reply.code(comment.created ? 201 : 200);
      return { id: String(comment.id), url: comment.url };
    },
  });

  appRoute(app, {
    method: "PUT",
    url: "/cards/:externalId",
    summary: "Replace the app's card wherever it is shown.",
    handler: async (request, row) => {
      const { externalId } = request.params as { externalId: string };
      const { card } = parseBody(CardBodySchema, request.body);
      if (row.botUserId == null) throw new Problem("notFound");
      const updated = await withData({ id: row.botUserId, isStaff: false }, (ctx) =>
        replaceAppCard(ctx, row.id, externalId, card),
      );
      return { id: String(updated.id) };
    },
  });

  appRoute(app, {
    method: "POST",
    url: "/notifications",
    summary: "Ring the bell of Theta users by their sub.",
    handler: async (request, row) => {
      const input = parseBody(AppNotificationSchema, request.body);
      return notifyFromApp(row, input);
    },
  });
}

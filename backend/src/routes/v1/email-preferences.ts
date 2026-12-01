import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { notificationsRepo, usersRepo, withData, type DataContext } from "../../data/index.ts";
import { defineRoute, SIGNED } from "../../http/define-route.ts";
import { ok } from "../../http/envelope.ts";
import { Problem } from "../../http/problems.ts";
import { verifyEmailPreferencesToken } from "../../modules/notifications/email-token.ts";
import { DEFAULT_PREFERENCES } from "../../modules/notifications/policy.ts";
import {
  EmailPreferencesSchema,
  UpdateEmailPreferencesBodySchema,
} from "../../schemas/notifications.ts";

/**
 * The email switches behind a notification mail's signed link (OSO-924). The
 * token is the whole credential: each request runs as its member under RLS,
 * and the schemas name only the email switches. Bad, expired or deleted is one
 * 404. `unsubscribe` is RFC 8058's one-click target, which a mail provider
 * POSTs without `X-Theta-Client` (exempted in `http/client-header.ts`).
 */

const TokenParams = z.object({ token: z.string().min(1).max(256) });

/** As the token's member, or `404`. */
function asTokenHolder<T>(token: string, fn: (ctx: DataContext) => Promise<T>): Promise<T> {
  const userId = verifyEmailPreferencesToken(token);
  if (userId == null) throw new Problem("notFound");
  return withData({ id: userId, isStaff: false }, async (ctx) => {
    if (!(await usersRepo.findUserById(ctx, userId))) throw new Problem("notFound");
    return fn(ctx);
  });
}

/** The whole row; the response schema keeps the email switches and drops the rest. */
async function current(ctx: DataContext) {
  return (await notificationsRepo.findPreferences(ctx)) ?? DEFAULT_PREFERENCES;
}

export async function emailPreferencesRoutes(app: FastifyInstance): Promise<void> {
  // RFC 8058's body is `List-Unsubscribe=One-Click`, urlencoded (parsed in
  // src/server.ts) or multipart (here). Nothing reads it: the POST is the request.
  app.addContentTypeParser(
    "multipart/form-data",
    { parseAs: "string" },
    (_request, body, done) => done(null, body),
  );

  defineRoute(app, {
    method: "GET",
    url: "/email-preferences/:token",
    visibility: SIGNED,
    summary: "Se email-indstillingerne et signeret link i en notifikationsmail gælder.",
    description:
      "The token from a notification mail's footer is the credential. Only the " +
      "email switches and the digest — nothing else about the member. A bad, " +
      "expired or deleted-account token is 404.",
    schema: { params: TokenParams },
    response: { data: EmailPreferencesSchema },
    handler: async (request) => ok(await asTokenHolder(request.params.token, current)),
  });

  defineRoute(app, {
    method: "PATCH",
    url: "/email-preferences/:token",
    unverified: "allowed",
    visibility: SIGNED,
    summary: "Ret email-indstillinger via det signerede link.",
    description: "§1.7: absent = untouched. Only the email switches and the digest exist here.",
    schema: { params: TokenParams, body: UpdateEmailPreferencesBodySchema },
    response: { data: EmailPreferencesSchema },
    handler: async (request) =>
      ok(
        await asTokenHolder(request.params.token, async (ctx) => {
          // Strict: only email keys, and an absent key is absent, not undefined.
          const patch = request.body as notificationsRepo.PreferencesPatch;
          if (Object.keys(patch).length > 0) {
            await notificationsRepo.upsertPreferences(ctx, patch);
          }
          return current(ctx);
        }),
      ),
  });

  defineRoute(app, {
    method: "POST",
    url: "/email-preferences/:token/unsubscribe",
    unverified: "allowed",
    visibility: SIGNED,
    summary: "Slå alle notifikationsmails fra via det signerede link (RFC 8058).",
    description:
      "Every email switch and the digest off, and email off on every group " +
      "override. Login codes and other account mail are not notifications and " +
      "keep coming. Accepts RFC 8058's form-encoded one-click body.",
    schema: { params: TokenParams },
    response: { data: EmailPreferencesSchema },
    handler: async (request) =>
      ok(
        await asTokenHolder(request.params.token, async (ctx) => {
          await notificationsRepo.turnOffAllEmails(ctx);
          return current(ctx);
        }),
      ),
  });
}

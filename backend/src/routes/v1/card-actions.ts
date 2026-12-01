import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { connectedAppsRepo } from "../../data/index.ts";
import { AUTHENTICATED, defineRoute } from "../../http/define-route.ts";
import { ok } from "../../http/envelope.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import messages from "../../messages/interop.ts";
import { pressCardButton } from "../../modules/interop/apps/cards.ts";
import {
  CardActionParams,
  CardActionResultSchema,
  ConnectedAppConsentSchema,
  ConnectedAppSlugParams,
} from "../../schemas/app-cards.ts";

/**
 * Connected apps, from the PERSON's side (contracts §4.2, and the consents
 * T2 records). Registered only with `THETA_INTEROP` on.
 *
 *  - `POST /posts/{postId}/card/actions/{actionId}` — a button on an app's
 *    card. An ordinary cookie-session mutation (`X-Theta-Client`), answered
 *    synchronously with the app's new card; see `pressCardButton`.
 *  - `GET /me/connected-apps`, `DELETE /me/connected-apps/{slug}` —
 *    Indstillinger → Forbundne apps: the apps the person let sign them in,
 *    and "Fjern adgang". Revoking means the next sign-in asks again
 *    (T2's `loadExistingGrant`), and the app can no longer post as them
 *    (`author.type = "user"` needs a live consent).
 */
export async function cardActionRoutes(app: FastifyInstance): Promise<void> {
  defineRoute(app, {
    method: "POST",
    url: "/posts/:postId/card/actions/:actionId",
    visibility: AUTHENTICATED,
    summary: "Tryk på en knap på en apps kort.",
    description:
      "Sends the signed `dk.theta.card.action` to the card's app (5 s timeout) " +
      "and answers with the new card the app returned, already stored, plus the " +
      "app's `message` for a toast. A button outside the viewer's `audience` is " +
      "`403`; a card or button that is gone is `404`. The app's own refusal (any " +
      "4xx) is `appRefused` with its sentence, keeping its status when it is " +
      "400/403/404/409/422 and as `409` otherwise, and the card is unchanged; " +
      "a timeout, a 5xx or an invalid card is " +
      "`502 appUnavailable` (\"<app> svarede ikke. Prøv igen.\").",
    schema: { params: CardActionParams },
    response: { data: CardActionResultSchema },
    handler: async (request) => {
      const user = request.requireUser();
      const { postId, actionId } = request.params;
      const outcome = await pressCardButton((fn) => request.data(fn), user.id, postId, actionId);
      return ok(outcome);
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/me/connected-apps",
    visibility: AUTHENTICATED,
    summary: "De apps, jeg har givet adgang til min Theta-konto.",
    description:
      "The viewer's live consents, newest first. Revoked ones are not listed; " +
      "an app the operator switched off is, with `app.disabled`, so the consent can still be removed.",
    response: { data: z.array(ConnectedAppConsentSchema) },
    handler: async (request) => {
      request.requireUser();
      const rows = await request.data((ctx) => connectedAppsRepo.myConsents(ctx));
      return ok(
        rows.map((r) => ({
          app: {
            slug: r.slug,
            name: r.name,
            description: r.description,
            logoUrl: r.logoUrl,
            disabled: r.disabledAt != null,
          },
          scopes: r.scopes,
          grantedAt: r.grantedAt.toISOString(),
        })),
      );
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/me/connected-apps/:slug",
    unverified: "allowed",
    visibility: AUTHENTICATED,
    summary: "Fjern en apps adgang til min Theta-konto.",
    description: "Revokes the viewer's consent. `404` when there is none to revoke.",
    schema: { params: ConnectedAppSlugParams },
    response: { noContent: true },
    handler: async (request) => {
      request.requireUser();
      const revoked = await request.data((ctx) => connectedAppsRepo.revokeMyConsent(ctx, request.params.slug));
      if (!revoked) throw new Problem("notFound", { message: t(messages).consentNotFound });
    },
  });
}

import { connectedAppsRepo, interopRepo } from "../../../data/index.ts";
import type { DataContext } from "../../../data/context.ts";
import type { AppCardRow, PostAppExtrasRow } from "../../../data/connected-apps.ts";
import { Problem } from "../../../http/problems.ts";
import { t } from "../../../lib/i18n.ts";
import messages from "../../../messages/interop.ts";
import type { AppCardWire, ViaAppWire } from "../../../schemas/app-cards.ts";
import { subForUser } from "../oidc/account.ts";
import { makeCloudEvent } from "../signature.ts";
import { CardSchema, mayPress, type Card } from "./card-schema.ts";
import { APP_EVENT_TYPES, clipText, postSignedEvent, webhookTargetFor } from "./events.ts";

/**
 * CARDS ON POSTS (contracts §4.1–§4.2) — how a stored card reaches a viewer,
 * how an app replaces one, and what pressing one of its buttons does.
 */

/** The app as a card or a byline names it. */
export interface AppIdentity {
  name: string;
  logoUrl: string | null;
  /**
   * Switched off (`interop-admin disable app`): the card is still drawn,
   * with its `via` chip and logo, but with no buttons — pressing one would
   * have to ask an app Theta no longer talks to.
   */
  disabled?: boolean;
}

/**
 * The card as THIS viewer sees it: the buttons they may press and no others,
 * and never the audience lists themselves (other people's ids). A stored card
 * that no longer passes the schema renders as nothing rather than as
 * something half-checked.
 */
export function cardForViewer(
  row: Pick<AppCardRow, "card" | "updatedAt">,
  app: AppIdentity,
  viewerId: number | null,
): AppCardWire | null {
  const parsed = CardSchema.safeParse(row.card);
  if (!parsed.success) return null;
  const card = parsed.data;
  const sub = viewerId == null ? null : subForUser(viewerId);
  return {
    externalId: card.externalId,
    title: card.title,
    subtitle: card.subtitle ?? null,
    badge: card.badge ?? null,
    fields: card.fields ?? [],
    body: card.body ?? null,
    actions: (app.disabled ? [] : (card.actions ?? []))
      .filter((a) => mayPress(a, sub))
      .map((a) => ({ id: a.id, label: a.label, style: a.style, confirm: a.confirm ?? null })),
    link: card.link ?? null,
    app: { name: app.name, logoUrl: app.logoUrl },
    updatedAt: row.updatedAt.toISOString(),
  };
}

/** The two app fields of a `PostCard`, from one row of `appExtrasFor`. */
export function appFieldsFor(
  extras: PostAppExtrasRow | undefined,
  viewerId: number | null,
): { viaApp: ViaAppWire | null; appCard: AppCardWire | null } {
  if (!extras?.app) return { viaApp: null, appCard: null };
  const app = { name: extras.app.name, logoUrl: extras.app.logoUrl };
  return {
    viaApp: extras.viaApp
      ? {
          ...app,
          postedAsApp: extras.authorId != null && extras.authorId === extras.app.botUserId,
        }
      : null,
    appCard: extras.card
      ? cardForViewer(extras.card, { ...app, disabled: extras.app.disabled }, viewerId)
      : null,
  };
}

/** The card as it is stored: exactly what passed the schema, nothing the app added beside it. */
export function storedCard(card: Card): Record<string, unknown> {
  return CardSchema.parse(card) as Record<string, unknown>;
}

/**
 * `PUT /app/cards/:externalId` — the app replaces its card. Runs as the app's
 * bot; a card on a post the bot cannot see (a group it was removed from) is a
 * 404 like an unknown one.
 */
export async function replaceAppCard(
  ctx: DataContext,
  appId: number,
  externalId: string,
  card: Card,
): Promise<AppCardRow> {
  if (card.externalId !== externalId) {
    throw new Problem("badRequest", {
      message: t(messages).cardExternalIdMismatch,
      fields: [{ path: "card.externalId", code: "badRequest", message: t(messages).cardExternalIdMismatch }],
    });
  }
  const existing = await connectedAppsRepo.findCardByExternalId(ctx, appId, externalId);
  if (!existing) throw new Problem("notFound", { message: t(messages).cardNotFound });
  const updated = await connectedAppsRepo.replaceCard(ctx, existing.id, storedCard(card));
  if (!updated) throw new Problem("notFound", { message: t(messages).cardNotFound });
  return updated;
}

/**
 * The statuses an app's refusal (any 4xx) keeps on its way to the browser.
 * Any other 4xx goes on as a 409: still the app's refusal and its sentence
 * (contracts §4.2), but never a 401 or a 429 that Theta's own client would
 * read as "signed out" or "slow down".
 */
const PASSED_THROUGH = new Set([400, 403, 404, 409, 422]);
const REFUSAL_FALLBACK_STATUS = 409;
const MESSAGE_MAX = 300;

function messageOf(body: unknown): string | null {
  if (!body || typeof body !== "object") return null;
  const b = body as { message?: unknown; error?: { message?: unknown } };
  const text =
    typeof b.message === "string" ? b.message : typeof b.error?.message === "string" ? b.error.message : null;
  return text && text.trim() !== "" ? clipText(text, MESSAGE_MAX) : null;
}

export interface CardActionOutcome {
  appCard: AppCardWire;
  message: string | null;
}

/**
 * A BUTTON WAS PRESSED (contracts §4.2). The person is waiting, so this is
 * synchronous: one signed `dk.theta.card.action` to the app, 5 s at most.
 *
 *  - `200 {card, message?}` → the new card is checked (CardSchema, and it must
 *    be the same card) and stored, and goes back with the app's message;
 *  - a 4xx → the app's refusal: its sentence (`{message}`, else "<app>
 *    afviste handlingen."), its status when that is one of `PASSED_THROUGH`
 *    and 409 otherwise, and the card stays as it was ("Allerede godkendt af …");
 *  - a timeout, a 5xx, any other status, or an answer that is not a valid
 *    card → "<app> svarede ikke. Prøv igen." (502 `appUnavailable`).
 *
 * A DISABLED app is never asked: its cards are drawn without buttons, and a
 * press that comes anyway (a page loaded before the switch) is the same
 * `appUnavailable`, saying "<app> er slået fra lige nu." instead.
 *
 * The audience is enforced HERE, not only by the client hiding the button: a
 * button a person may not press is a 403 whatever sends the request.
 *
 * `data` runs a function in the viewer's own transaction (`request.data`);
 * the HTTP call to the app happens BETWEEN two of them, never inside one, so
 * no transaction is held open while an app thinks.
 */
export async function pressCardButton(
  data: <T>(fn: (ctx: DataContext) => Promise<T>) => Promise<T>,
  viewerId: number,
  postId: number,
  actionId: string,
): Promise<CardActionOutcome> {
  const m = t(messages);
  const found = await data(async (ctx) => {
    const card = await connectedAppsRepo.findCardByPostId(ctx, postId);
    if (!card) return null;
    const app = await interopRepo.findConnectedAppById(ctx, card.appId);
    const me = (await connectedAppsRepo.liveUsers(ctx, [viewerId])).get(viewerId);
    return app ? { card, app, name: me?.name ?? "" } : null;
  });
  if (!found) throw new Problem("notFound", { message: m.cardNotFound });
  if (found.app.disabledAt != null) {
    throw new Problem("appUnavailable", { message: m.appDisabled(found.app.name) });
  }

  const parsed = CardSchema.safeParse(found.card.card);
  const action = parsed.success ? parsed.data.actions?.find((a) => a.id === actionId) : undefined;
  if (!parsed.success || !action) throw new Problem("notFound", { message: m.cardActionNotFound });
  const sub = subForUser(viewerId);
  if (!mayPress(action, sub)) throw new Problem("forbidden", { message: m.cardActionNotForYou });

  const app = { name: found.app.name, logoUrl: found.app.logoUrl };
  const unavailable = () => new Problem("appUnavailable", { message: m.appDidNotAnswer(app.name) });
  const target = await webhookTargetFor(found.app.id);
  if (!target) throw unavailable();

  const event = makeCloudEvent({
    type: APP_EVENT_TYPES.cardAction,
    subject: `posts/${postId}`,
    data: {
      cardExternalId: found.card.externalId,
      actionId,
      postId: String(postId),
      user: { sub, name: found.name },
    },
  });
  const result = await postSignedEvent(target, event);
  if (result.kind === "failed") throw unavailable();

  if (result.status >= 200 && result.status < 300) {
    const body = (result.body ?? {}) as { card?: unknown };
    const next = CardSchema.safeParse(body.card);
    if (!next.success || next.data.externalId !== found.card.externalId) throw unavailable();
    const stored = await data((ctx) => connectedAppsRepo.replaceCard(ctx, found.card.id, storedCard(next.data)));
    const appCard = stored ? cardForViewer(stored, app, viewerId) : null;
    if (!appCard) throw unavailable();
    return { appCard, message: messageOf(result.body) };
  }

  if (result.status >= 400 && result.status < 500) {
    throw new Problem("appRefused", {
      status: PASSED_THROUGH.has(result.status) ? result.status : REFUSAL_FALLBACK_STATUS,
      message: messageOf(result.body) ?? m.appRefused(app.name),
    });
  }
  throw unavailable();
}

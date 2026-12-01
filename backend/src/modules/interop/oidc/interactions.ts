import type { FastifyReply, FastifyRequest } from "fastify";
import { errors, type InteractionResults } from "oidc-provider";
import { ANONYMOUS, interopRepo, oidcRepo, verificationsRepo, withData } from "../../../data/index.ts";
import { avatarObject } from "../../../http/serialize.ts";
import { Problem } from "../../../http/problems.ts";
import { t } from "../../../lib/i18n.ts";
import messages from "../../../messages/interop.ts";
import { displayName } from "../../users/display-name.ts";
import { subForUser } from "./account.ts";
import { errorPage } from "./pages.ts";
import { APP_SCOPE, oidcProvider, PERSON_SCOPES, pinIssuerOrigin } from "./provider.ts";

/**
 * The interaction endpoints — where a sign-in request that needs a person
 * comes to Theta (contracts §3; the browser reaches them through Next's
 * `/oidc/:path*` rewrite, so they sit under the path oidc-provider scoped its
 * `_interaction` cookie to):
 *
 *   GET  /oidc/interaction/:uid           the provider redirects here. No Theta
 *        session -> /login, back to /forbind/:uid after. A login step -> done
 *        with the Theta session, straight back to the provider. A consent step
 *        -> the consent page /forbind/:uid.
 *   GET  /oidc/interaction/:uid/app       which app is asking — for the login
 *        page, before anyone is signed in.
 *   GET  /oidc/interaction/:uid/details   what the consent page shows.
 *   POST /oidc/interaction/:uid/confirm   "Tillad": remember it, back to the provider.
 *   POST /oidc/interaction/:uid/abort     "Afvis": access_denied to the app.
 *
 * The two POSTs are cookie-authenticated mutations, so the root CSRF rule
 * applies to them (X-Theta-Client, Origin) — src/auth/plugin.ts exempts the
 * provider's own endpoints under /oidc, not these.
 */

type Interaction = Awaited<ReturnType<ReturnType<typeof oidcProvider>["interactionDetails"]>>;

/** The interaction this browser holds for `uid`, or null when there is none (or it expired). */
async function interactionFor(
  request: FastifyRequest,
  reply: FastifyReply,
  uid: string,
): Promise<Interaction | null> {
  pinIssuerOrigin(request.raw);
  try {
    const interaction = await oidcProvider().interactionDetails(request.raw, reply.raw);
    return interaction.uid === uid ? interaction : null;
  } catch (err) {
    if (err instanceof errors.SessionNotFound) return null;
    throw err;
  }
}

function notFound(): Problem {
  return new Problem("notFound", { message: t(messages).interactionNotFound });
}

/** The person to sign in as, or 401 — the same refusal any signed-in-only route gives. */
function signedInSub(request: FastifyRequest): string {
  return subForUser(request.requireUser().id);
}

/** Is this interaction a consent step for exactly the person now signed in to Theta? */
function awaitsConsentFrom(interaction: Interaction, sub: string): boolean {
  return interaction.prompt.name === "consent" && interaction.session?.accountId === sub;
}

/** The finished step's result, handed back; the answer is where to send the browser next. */
async function finish(
  request: FastifyRequest,
  reply: FastifyReply,
  result: InteractionResults,
  merge: boolean,
): Promise<string> {
  return oidcProvider().interactionResult(request.raw, reply.raw, result, {
    mergeWithLastSubmission: merge,
  });
}

export async function enterInteraction(
  request: FastifyRequest<{ Params: { uid: string } }>,
  reply: FastifyReply,
): Promise<void> {
  const { uid } = request.params;
  const interaction = await interactionFor(request, reply, uid);
  if (!interaction) {
    await reply
      .code(400)
      .type("text/html; charset=utf-8")
      .send(errorPage("session_not_found", "interaction not found"));
    return;
  }

  if (asksForAppScope(interaction)) {
    const returnTo = await finish(
      request,
      reply,
      { error: "invalid_scope", error_description: "the app scope is for client credentials only" },
      false,
    );
    await reply.redirect(returnTo, 303);
    return;
  }

  const user = request.optionalUser();
  if (!user) {
    // Back to the consent page, not here: it is a Next page, so the login
    // form's client-side navigation lands on something it can render, and
    // the page sends a not-yet-logged-in interaction back through this route.
    await reply.redirect(`/login?redirect=${encodeURIComponent(`/forbind/${uid}`)}`, 303);
    return;
  }

  const sub = subForUser(user.id);
  if (!awaitsConsentFrom(interaction, sub)) {
    // A login step, or a consent step left over from another account: the
    // Theta session answers it. oidc-provider itself handles the case where
    // its session belongs to someone else (it ends that session first).
    const returnTo = await finish(request, reply, { login: { accountId: sub } }, false);
    await reply.redirect(returnTo, 303);
    return;
  }
  await reply.redirect(`/forbind/${uid}`, 303);
}

/** The scopes the consent page lists, in its order, each with its line. `openid` is the sign-in itself. */
const SCOPE_LABEL = {
  profile: "scopeProfile",
  email: "scopeEmail",
  verifications: "scopeVerifications",
  groups: "scopeGroups",
  feed: "scopeFeed",
  posts: "scopePosts",
} as const;

/**
 * The client-credentials scope (contracts §3) is never a person's to grant.
 * An authorization request that asks for it is refused here, at its first
 * interaction — which every such request reaches: the grant can only gain
 * scopes through `confirmInteraction` (person scopes only) or
 * `loadExistingGrant` (a stored consent, likewise), so a request naming `app`
 * always finds it missing and always comes through this door.
 */
function asksForAppScope(interaction: Interaction): boolean {
  return String(interaction.params.scope ?? "").split(" ").includes(APP_SCOPE);
}

/**
 * The interaction's app, or null when it is unknown or switched off
 * (`interop-admin disable app`). A consent page opened before the switch
 * then answers 404 like an unknown app, and "Tillad" writes no consent: the
 * provider would refuse the resumed sign-in anyway (its Client lookup no
 * longer finds the app), but nothing should be recorded for an app Theta is
 * not talking to.
 */
async function enabledApp(clientId: string) {
  const app = await withData(ANONYMOUS, (ctx) => interopRepo.findConnectedAppByClientId(ctx, clientId));
  return app && app.disabledAt == null ? app : null;
}

export interface InteractionDetailsBody {
  /** `continue`: the page should send the browser back to GET /oidc/interaction/:uid. */
  next: "consent" | "continue";
  app?: { name: string; description: string | null; logoUrl: string | null };
  scopes?: { scope: string; label: string }[];
  user?: { name: string; avatarUrl: string };
}

export async function interactionDetails(
  request: FastifyRequest<{ Params: { uid: string } }>,
  reply: FastifyReply,
): Promise<InteractionDetailsBody> {
  const sub = signedInSub(request);
  const interaction = await interactionFor(request, reply, request.params.uid);
  if (!interaction) throw notFound();
  if (!awaitsConsentFrom(interaction, sub)) return { next: "continue" };

  const clientId = String(interaction.params.client_id);
  const app = await enabledApp(clientId);
  if (!app) throw notFound();

  const m = t(messages);
  const requested = new Set(String(interaction.params.scope ?? "").split(" "));
  const user = request.requireUser();
  const name = displayName(user);
  /**
   * The verifications label names the providers configured HERE ("f.eks.
   * DN-medlemskab" on an instance whose one provider is DN) — the registry is
   * data, and no organisation's name is written into Theta's code.
   */
  const providerNames = requested.has("verifications")
    ? (await withData(ANONYMOUS, (ctx) => verificationsRepo.listProviders(ctx))).map((p) => p.shortName)
    : [];
  const label = (scope: keyof typeof SCOPE_LABEL): string => {
    if (scope === "verifications") return m.scopeVerifications(providerNames);
    // Names the app, as the posts will: "vises som 'via <app>'".
    if (scope === "posts") return m.scopePosts(app.name);
    if (scope === "groups") return m.scopeGroups(app.name);
    if (scope === "feed") return m.scopeFeed(app.name);
    return m[SCOPE_LABEL[scope]];
  };
  return {
    next: "consent",
    app: { name: app.name, description: app.description, logoUrl: app.logoUrl },
    scopes: (Object.keys(SCOPE_LABEL) as (keyof typeof SCOPE_LABEL)[])
      .filter((scope) => requested.has(scope))
      .map((scope) => ({ scope, label: label(scope) })),
    user: { name, avatarUrl: avatarObject({ name, avatarUploadId: user.avatarUploadId }).medium },
  };
}

export interface InteractionAppBody {
  app: { name: string; description: string | null; logoUrl: string | null };
}

/**
 * Which app this sign-in is for, so the login page can say why the reader is
 * signing in ("Vores DN bruger Theta til at logge dig ind") rather than look
 * like any other login. No session needed — the reader has none yet — but the
 * interaction cookie is: only the browser in the middle of this sign-in learns
 * the app, and only what the consent page would show it anyway.
 */
export async function interactionApp(
  request: FastifyRequest<{ Params: { uid: string } }>,
  reply: FastifyReply,
): Promise<InteractionAppBody> {
  const interaction = await interactionFor(request, reply, request.params.uid);
  if (!interaction) throw notFound();
  const clientId = String(interaction.params.client_id);
  const app = await enabledApp(clientId);
  if (!app) throw notFound();
  return { app: { name: app.name, description: app.description, logoUrl: app.logoUrl } };
}

/**
 * "Tillad". Grants what the provider found missing, and remembers the whole
 * set for the next sign-in (`connected_app_consents`, own row — so through
 * `request.data()`, as the person).
 */
export async function confirmInteraction(
  request: FastifyRequest<{ Params: { uid: string } }>,
  reply: FastifyReply,
): Promise<{ redirectTo: string }> {
  const sub = signedInSub(request);
  const interaction = await interactionFor(request, reply, request.params.uid);
  if (!interaction) throw notFound();
  if (!awaitsConsentFrom(interaction, sub)) {
    throw new Problem("conflict", { message: t(messages).interactionNotWaiting });
  }
  const clientId = String(interaction.params.client_id);
  const app = await enabledApp(clientId);
  if (!app) throw notFound();

  const provider = oidcProvider();
  const grant =
    (interaction.grantId ? await provider.Grant.find(interaction.grantId) : undefined) ??
    new provider.Grant({ accountId: sub, clientId });
  const details = interaction.prompt.details as {
    missingOIDCScope?: string[];
    missingOIDCClaims?: string[];
    missingResourceScopes?: Record<string, string[]>;
  };
  // Person scopes only: `app` is refused at the door (`asksForAppScope`), and
  // never granted here even if a request got this far.
  const missing = (details.missingOIDCScope ?? []).filter((s) =>
    (PERSON_SCOPES as readonly string[]).includes(s),
  );
  if (missing.length > 0) grant.addOIDCScope(missing.join(" "));
  if (details.missingOIDCClaims) grant.addOIDCClaims(details.missingOIDCClaims);
  for (const [indicator, scopes] of Object.entries(details.missingResourceScopes ?? {})) {
    grant.addResourceScope(indicator, scopes.join(" "));
  }
  const grantId = await grant.save();

  const granted = String(interaction.params.scope ?? "")
    .split(" ")
    .filter((s): s is (typeof PERSON_SCOPES)[number] => (PERSON_SCOPES as readonly string[]).includes(s));
  const userId = request.requireUser().id;
  await request.data(async (ctx) => {
    const before = await oidcRepo.findActiveConsent(ctx, userId, app.id);
    const scopes = [...new Set([...(before?.scopes ?? []), ...granted])].sort();
    await oidcRepo.upsertConsent(ctx, userId, app.id, scopes);
  });

  return { redirectTo: await finish(request, reply, { consent: { grantId } }, true) };
}

/** "Afvis": the app gets `error=access_denied`; nothing is remembered. */
export async function abortInteraction(
  request: FastifyRequest<{ Params: { uid: string } }>,
  reply: FastifyReply,
): Promise<{ redirectTo: string }> {
  signedInSub(request);
  const interaction = await interactionFor(request, reply, request.params.uid);
  if (!interaction) throw notFound();
  const redirectTo = await finish(
    request,
    reply,
    { error: "access_denied", error_description: "End-User aborted interaction" },
    false,
  );
  return { redirectTo };
}

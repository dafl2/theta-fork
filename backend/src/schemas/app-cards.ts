import { z } from "zod";
import { timestamp } from "./common.ts";

/**
 * Connected apps on Theta's own wire (contracts §4): the card an app attached
 * to a post, "via <app>" beside a post an app wrote, and the person's list of
 * apps under Indstillinger. A LEAF module with no imports from the other
 * schema files, so `posts.ts` and `notifications.ts` can take these without
 * an import cycle (the same arrangement as `verification-refs.ts`).
 *
 * The App API itself (`/api/v1/app/*`) is NOT in this document: it is the
 * apps' contract, answered in bare JSON, and lives in docs/contracts.md.
 */

/** The app, as a person sees it: its name and its logo (which may not load). */
export const AppIdentitySchema = z
  .object({
    name: z.string(),
    /** The app's own URL. It may 404; a client falls back to the initial. */
    logoUrl: z.string().nullable(),
  })
  .meta({ id: "AppIdentity" });

/**
 * A post that came in through the App API. `postedAsApp` is the difference
 * between the two authors §4 allows: `true` — the app's own account wrote it,
 * and the byline IS the app (its name and logo, not a bot badge); `false` — a
 * person wrote it through the app, and the byline is theirs with "via <app>"
 * beside it.
 */
export const ViaAppSchema = AppIdentitySchema.extend({
  postedAsApp: z.boolean(),
}).meta({ id: "ViaApp" });

export const AppCardToneSchema = z
  .enum(["neutral", "info", "success", "warning", "danger"])
  .meta({ id: "AppCardTone" });

/**
 * One button, as THIS viewer may press it. `audience` never reaches the wire:
 * it is a list of other people's ids, and the only fact a client needs from it
 * — "may I press this?" — is answered by the button being here at all.
 */
export const AppCardActionSchema = z
  .object({
    id: z.string(),
    label: z.string(),
    style: z.enum(["primary", "secondary", "danger"]),
    /** Ask "are you sure?" with this text before sending; `null`: send at once. */
    confirm: z.string().nullable(),
  })
  .meta({ id: "AppCardAction" });

/**
 * The card (`theta.card/v1`) as it is rendered for the viewer — below the
 * post's body, in Theta's own card primitives (web: `AppCard`).
 */
export const AppCardSchema = z
  .object({
    externalId: z.string(),
    title: z.string(),
    subtitle: z.string().nullable(),
    badge: z.object({ text: z.string(), tone: AppCardToneSchema }).nullable(),
    fields: z.array(z.object({ label: z.string(), value: z.string() })),
    body: z.string().nullable(),
    /** Only the buttons this viewer may press; empty for a signed-out reader. */
    actions: z.array(AppCardActionSchema),
    /** An absolute https link into the app. */
    link: z.object({ label: z.string(), url: z.string() }).nullable(),
    /** Which app answers the buttons — the name its error message uses. */
    app: AppIdentitySchema,
    updatedAt: timestamp(),
  })
  .meta({ id: "AppCard" });

export type AppCardWire = z.infer<typeof AppCardSchema>;
export type ViaAppWire = z.infer<typeof ViaAppSchema>;

/** `POST /posts/{postId}/card/actions/{actionId}` — the app's answer. */
export const CardActionResultSchema = z
  .object({
    appCard: AppCardSchema,
    /** The app's own sentence for the toast, when it gave one. */
    message: z.string().nullable(),
  })
  .meta({ id: "CardActionResult" });

/** An app the viewer has let sign them in (Indstillinger → Forbundne apps). */
export const ConnectedAppConsentSchema = z
  .object({
    app: AppIdentitySchema.extend({
      slug: z.string(),
      description: z.string().nullable(),
      /**
       * Switched off by the operator: it cannot sign anybody in or act for
       * them now, but the consent stands until the person removes it.
       */
      disabled: z.boolean(),
    }).meta({ id: "ConnectedAppSummary" }),
    /** The OIDC scopes granted: `openid`, `profile`, `email`, `verifications`. */
    scopes: z.array(z.string()),
    grantedAt: timestamp(),
  })
  .meta({ id: "ConnectedAppConsent" });

export const CardActionParams = z.object({
  postId: z.coerce.number().int().positive(),
  actionId: z.string().min(1).max(64),
});

export const ConnectedAppSlugParams = z.object({ slug: z.string().min(1).max(64) });

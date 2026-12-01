import { z } from "zod";

/**
 * `theta.card/v1` — THE NATIVE ACTION CARD A CONNECTED APP ATTACHES TO A POST
 * (contracts §4.1). The app sends it on `POST /app/posts` and
 * `PUT /app/cards/:externalId`, and answers a button press with a new one
 * (§4.2); every one of those is checked against THIS schema before it is
 * stored, so what the web renders has always passed it.
 *
 * The contract's limits are the ones it states (title 120, subtitle 160, body
 * 500, at most 6 fields and 3 actions). Where it states none — a field's
 * label, an action's label — the bound here is generous rather than tight:
 * it exists so a card cannot be a megabyte, not to second-guess the app's
 * wording.
 *
 * Unknown keys are dropped rather than refused (`z.object`), so an app that
 * adds a field a later card version defines still renders on this one.
 */

export const CARD_VERSION = "theta.card/v1";

export const CARD_LIMITS = {
  externalId: 200,
  title: 120,
  subtitle: 160,
  body: 500,
  fields: 6,
  actions: 3,
  badgeText: 60,
  fieldLabel: 100,
  fieldValue: 500,
  actionId: 64,
  actionLabel: 80,
  confirm: 300,
  audience: 1000,
  linkLabel: 80,
  url: 2000,
} as const;

export const CARD_TONES = ["neutral", "info", "success", "warning", "danger"] as const;
export const ACTION_STYLES = ["primary", "secondary", "danger"] as const;

const nonEmpty = (max: number) => z.string().trim().min(1).max(max);

/** An absolute https URL — the only kind a card may link to. */
const httpsUrl = z
  .string()
  .max(CARD_LIMITS.url)
  .refine((value) => {
    try {
      return new URL(value).protocol === "https:";
    } catch {
      return false;
    }
  }, "Skal være en absolut https-adresse.");

export const CardActionSchema = z.object({
  id: nonEmpty(CARD_LIMITS.actionId),
  label: nonEmpty(CARD_LIMITS.actionLabel),
  style: z.enum(ACTION_STYLES),
  /** Theta subs. Omitted: everyone who can see the post. */
  audience: z.array(z.string().min(1).max(64)).max(CARD_LIMITS.audience).optional(),
  confirm: z.string().trim().min(1).max(CARD_LIMITS.confirm).optional(),
});

export const CardSchema = z
  .object({
    version: z.literal(CARD_VERSION),
    externalId: nonEmpty(CARD_LIMITS.externalId),
    title: nonEmpty(CARD_LIMITS.title),
    subtitle: z.string().max(CARD_LIMITS.subtitle).optional(),
    badge: z
      .object({ text: nonEmpty(CARD_LIMITS.badgeText), tone: z.enum(CARD_TONES) })
      .optional(),
    fields: z
      .array(
        z.object({
          label: nonEmpty(CARD_LIMITS.fieldLabel),
          value: z.string().max(CARD_LIMITS.fieldValue),
        }),
      )
      .max(CARD_LIMITS.fields)
      .optional(),
    body: z.string().max(CARD_LIMITS.body).optional(),
    actions: z
      .array(CardActionSchema)
      .max(CARD_LIMITS.actions)
      .refine((actions) => new Set(actions.map((a) => a.id)).size === actions.length, {
        message: "To knapper har samme id.",
      })
      .optional(),
    link: z.object({ label: nonEmpty(CARD_LIMITS.linkLabel), url: httpsUrl }).optional(),
  });

export type Card = z.infer<typeof CardSchema>;
export type CardAction = z.infer<typeof CardActionSchema>;

/** May the person behind `sub` press this button? A signed-out viewer never may. */
export function mayPress(action: Pick<CardAction, "audience">, sub: string | null): boolean {
  if (sub == null) return false;
  return action.audience === undefined || action.audience.includes(sub);
}

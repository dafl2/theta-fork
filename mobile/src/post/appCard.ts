/**
 * A connected app's card under a post: the rules the native card shares with
 * the web's components/interop/AppCard.tsx. Pure (no React Native), so
 * scripts/check-app-card.cjs can run it under plain node.
 */

/**
 * The newer of two copies of a card: the answer to a press (`local`) stays
 * until the feed brings a later one. Equal keeps the local copy, as the web does.
 */
export function newerCard<C extends { updatedAt: string }>(local: C | null, server: C): C {
  return local && new Date(local.updatedAt).getTime() >= new Date(server.updatedAt).getTime() ? local : server;
}

/** `theta.card/v1` tones onto the app's chip tones (src/ui/Chip.tsx). */
export const TONE = {
  neutral: "plain",
  info: "primary",
  success: "green",
  warning: "warn",
  danger: "danger",
} as const satisfies Record<"neutral" | "info" | "success" | "warning" | "danger", string>;

/** `theta.card/v1` button styles onto the app's button variants (src/ui/Button.tsx). */
export const VARIANT = {
  primary: "primary",
  secondary: "secondary",
  danger: "destructive",
} as const satisfies Record<"primary" | "secondary" | "danger", string>;

export type PressResult = { ok: true; message?: string | null } | { ok: false; status: number; message?: string | null };

/**
 * What a press says under the card: the app's own message, else "Udført"; a
 * refusal's sentence (the server passes the app's on, 409 "Allerede godkendt
 * af …"). Without one, as the web: that the app did not answer for a 502
 * (`appUnavailable`) or no network at all, else the generic "Det lykkedes
 * ikke. Prøv igen."
 */
export function pressOutcome(
  result: PressResult,
  t: { done: string; failed: string; unavailable: (app: string) => string },
  app: string,
): { kind: "success" | "error"; text: string } {
  const message = result.message?.trim();
  if (result.ok) return { kind: "success", text: message || t.done };
  if (message) return { kind: "error", text: message };
  return { kind: "error", text: result.status === 502 || result.status === 0 ? t.unavailable(app) : t.failed };
}

/**
 * A PICTURE'S DESCRIPTION — the clients' rules, one copy for the web and
 * Native (OSO-1339, WCAG 1.1.1). Pure, so `mobile/` imports it as it imports
 * the other `next-app/lib` modules. The server's twin is
 * `backend/src/lib/alt-text.ts`; keep the two in step.
 */

/** The longest description the server accepts. */
export const MAX_ALT_TEXT_LENGTH = 1000;

/** Trimmed; blank (or absent) is `null`, "no description". */
export function normalizeAltText(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

/**
 * A picture's accessible name, with its uploader's description after it:
 * "Vis billede 1 af 3: En kat i et vindue". Without one, the name is today's.
 */
export function withAltText(label: string, alt: string | null | undefined): string {
  const words = normalizeAltText(alt);
  return words ? `${label}: ${words}` : label;
}

/** How much of the front picture's description a stack's button name carries. */
export const STACK_ALT_TEXT_MAX = 150;

/**
 * A stack's button name ("Vis 3 billeder"), with the FRONT picture's
 * description after it when it has one — cut at a word, with "…", past
 * `STACK_ALT_TEXT_MAX` characters. Not every picture's: a button read out
 * for a minute is no button, and the lightbox the stack opens names each
 * picture with its own words.
 */
export function stackLabel(label: string, items: readonly { kind: string; altText?: string | null }[]): string {
  const front = items[0];
  const words = front && describable(front.kind) ? normalizeAltText(front.altText) : null;
  if (!words) return label;
  if (words.length <= STACK_ALT_TEXT_MAX) return withAltText(label, words);
  const cut = words.slice(0, STACK_ALT_TEXT_MAX);
  const atWord = cut.lastIndexOf(" ");
  return withAltText(label, `${(atWord > 0 ? cut.slice(0, atWord) : cut).trimEnd()}…`);
}

/**
 * The `altText` half of one attachment in a write's `attachments[]`.
 *
 * ONLY A DESCRIPTION THE MEMBER TOUCHED IS SENT (`edited`): typed in the
 * field, or prefilled from a pasted picture. Everything else sends nothing,
 * which the server reads as "leave it" — so a composer that never drew the
 * field, or an editor that only fixed a typo in the text, cannot clear a
 * description by accident. A touched one sends what it says, blank as `null`.
 */
export function altTextInput(row: {
  /** A picture or a video: what the server keeps a description on (`describable`). */
  describable: boolean;
  altText?: string | null | undefined;
  edited?: boolean | undefined;
}): { altText: string | null } | Record<string, never> {
  return row.describable && row.edited ? { altText: normalizeAltText(row.altText) } : {};
}

/**
 * What may carry a description (OSO-1339), the server's `describable`
 * (backend/src/lib/alt-text.ts): a picture, for those who cannot see it, and
 * a video, for those who cannot see it or cannot hear it.
 */
export function describable(kind: string): boolean {
  return kind === "image" || kind === "video";
}

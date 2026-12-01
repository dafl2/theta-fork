/**
 * A PICTURE'S OR A VIDEO'S DESCRIPTION — the backend's half of the rules (OSO-1339).
 *
 * The clients' twin is `next-app/lib/altText.ts` (shared by the web and
 * Native), which this service cannot import: keep the two in step. The server
 * is the authority — the cap is enforced by the attach bodies' schema, the
 * normalising here, whatever a client sent.
 */

/**
 * What may carry one (OSO-1339): a picture (for those who cannot see it) and a
 * video (for those who cannot see it or cannot hear it). Never a file or a
 * sound clip.
 */
export function describable(kind: string): boolean {
  return kind === "image" || kind === "video";
}

/** The longest description an attach body accepts. */
export const MAX_ALT_TEXT_LENGTH = 1000;

/** Trimmed; blank (or absent) is `null`, "no description". */
export function normalizeAltText(raw: string | null | undefined): string | null {
  const trimmed = raw?.trim() ?? "";
  return trimmed === "" ? null : trimmed;
}

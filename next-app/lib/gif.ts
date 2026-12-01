/**
 * Whether an attachment is a GIF, the one picture that moves (OSO-1339, WCAG
 * 2.2.2): the rule behind the web's and Native's pause button, in one place.
 * An animated WebP cannot be told from a still one by its type, so it has no
 * button.
 */
export function isGif(a: { contentType?: string | null }): boolean {
  return a.contentType === "image/gif";
}

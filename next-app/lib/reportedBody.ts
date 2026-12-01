/**
 * A REPORTED BODY ON A FLAG CARD, the same on the web (ModerationQueue) and in
 * the app (mobile/src/admin/logic.ts): what the copy keeps, and whether there
 * is a body box to draw at all (OSO-1204).
 */

/**
 * THE NOTE SAYS "billeder og filer er ikke med", SO NONE MAY RENDER (OSO-699).
 *
 * A copy of a deleted post can still carry inline `<img>` markup (legacy
 * bodies embed `/theta/media/…` addresses that no longer resolve), and a row
 * of broken image boxes directly under that note would contradict it. Emoji
 * are the one `<img>` the copy legitimately keeps: the serializer relocates
 * them onto live signed URLs (`relocateEmojiHtml`, `class="theta-emoji"`).
 */
export function stripCopyImages(html: string): string {
  return html.replace(/<img\b[^>]*>/gi, (tag) => (tag.includes("theta-emoji") ? tag : ""));
}

/** Words, or something embedded of its own (a picture, a video, a YouTube box); without, no body box is drawn. */
export function hasBody(html: string): boolean {
  return (
    /<(img|video|iframe|svg|audio|picture)\b|class="[^"]*lazyYT/i.test(html) ||
    html.replace(/<[^>]*>|&nbsp;/g, "").trim() !== ""
  );
}

/**
 * What the frontend ACTUALLY receives and ACTUALLY renders.
 *
 * Comparing our markdown output against `posts.cooked` measures the wrong
 * thing, because `cooked` is not the contract. Two lossy passes sit between
 * the cooker and the pixels:
 *
 *   1. Server side, `Theta::FeedItemSerializer#body_html` rewrites `cooked`
 *      before it is ever serialised — it deletes every upload image, deletes
 *      poll markup, collapses `<br>` runs and drops empty paragraphs.
 *      (discourse-plugin/app/serializers/theta/feed_item_serializer.rb:130-160)
 *   2. Client side, `next-app/lib/processCooked.ts` deletes onebox cards,
 *      rewrites onebox link text back to the bare href, converts YouTube
 *      links to embeds, and strips images, audio and file attachments out of
 *      the body into separate props.
 *
 * So a difference that either pass would have erased is not a difference the
 * product can observe. The audit reports parity at both the `cooked` level and
 * this delivered level, and the delivered number is the one that decides the
 * verdict.
 *
 * Pass 1 is reimplemented here (it is Ruby); pass 2 is IMPORTED from the real
 * frontend module rather than copied, so this measurement cannot drift away
 * from the code it claims to be measuring.
 */

import {
  processCooked,
  extractAndStripImages,
  extractAndStripAudio,
  extractAndStripFiles,
} from "../../../next-app/lib/processCooked.ts";

/**
 * `Theta::FeedItemSerializer#body_html`, minus the two steps that need the
 * database (display-name substitution into mention links, and per-group custom
 * emoji shortcode expansion). Both of those run identically over either input,
 * so leaving them out cannot flatter our side.
 */
export function serializerBodyHtml(cooked: string): string {
  let html = cooked;
  html = html.replace(/<div class="lightbox-wrapper">[\s\S]*?<\/div>\s*<\/a>\s*<\/div>/gi, "");
  html = html.replace(
    /<a[^>]*href="[^"]*(?:\/uploads\/|upload:\/\/)[^"]*"[^>]*>[\s\S]*?<\/a>/gi,
    (match) => (/class="[^"]*\battachment\b/.test(match) ? match : ""),
  );
  html = html.replace(/<img[^>]*src="[^"]*(?:\/uploads\/|upload:\/\/)[^"]*"[^>]*\/?>/gi, "");
  html = html.replace(/<div[^>]*class="poll[^"]*"[^>]*>[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/gi, "");
  html = html.replace(/(?:<br\s*\/?\s*>\s*)+/gi, "<br>");
  html = html.replace(/<br\s*\/?\s*>(\s*<\/p>)/gi, "$1");
  html = html.replace(/<p>\s*(?:<br\s*\/?\s*>\s*)*<\/p>/g, "");
  // `Theta::Mentions.rewrite` step 1: Discourse's `/u/<name>` mention anchors
  // are repointed at the Next.js profile route. The step also swaps the link
  // TEXT to the user's display name, which needs the database — left out, and
  // left out symmetrically, so it cannot flatter either side.
  html = html.replace(
    /<a\b[^>]*class="mention"[^>]*href="\/u\/(\w+)"[^>]*>/gi,
    (_match, username: string) => `<a class="mention" href="/profil/${username}">`,
  );
  return html.trim();
}

/**
 * The body HTML that actually reaches the DOM: serializer pass, then the
 * frontend's own pass, with images / audio / files pulled out exactly as
 * `RichContent` pulls them out.
 */
export function deliveredHtml(cooked: string): string {
  const serialised = serializerBodyHtml(cooked);
  const processed = processCooked(serialised);
  const { html: withoutImages } = extractAndStripImages(processed);
  const { html: withoutAudio } = extractAndStripAudio(withoutImages);
  const { html: withoutFiles } = extractAndStripFiles(withoutAudio);
  return withoutFiles.trim();
}

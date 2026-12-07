import MarkdownIt from "markdown-it";

/**
 * A COMMENT'S TEXT FORMATTED WHILE IT IS BEING SENT.
 *
 * The server formats a body (`backend/src/lib/markdown.ts`), and its HTML
 * replaces this a round trip later. Until then the placeholder is formatted
 * with the same markdown-it settings, so bold, lists, links and line breaks
 * do not show as typed and then change. Mentions, custom emoji and hashtags
 * are the server's own rules and are left as typed here.
 *
 * `html: false` escapes anything typed as HTML, and markdown-it refuses
 * `javascript:` and similar links, so the output is safe to draw as it is.
 * Loaded with `import()` by the one caller, so it is fetched when the first
 * comment is sent rather than with every page.
 */
const md = new MarkdownIt("default", {
  html: false,
  linkify: true,
  breaks: true,
  typographer: true,
});
md.disable("replacements");
md.disable("table");

export function renderMarkdownPreview(raw: string): string {
  return md.render(raw);
}

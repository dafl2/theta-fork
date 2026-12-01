/**
 * The words of a post's or a comment's HTML as plain text, a paragraph a line
 * (with a blank line between paragraphs): what "copy the text" puts on the
 * clipboard. Pictures, videos and link previews are not text and stay out.
 */
export function plainTextOf(html: string): string {
  const doc = new DOMParser().parseFromString(html, "text/html");
  doc.querySelectorAll("img, video, audio, figure, aside, .onebox, script, style").forEach((el) => el.remove());
  doc.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
  doc.querySelectorAll("li").forEach((el) => el.append("\n"));
  doc.querySelectorAll("p, div, h1, h2, h3, h4, h5, h6, blockquote, pre, ul, ol").forEach((el) => el.append("\n\n"));
  return (doc.body.textContent ?? "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

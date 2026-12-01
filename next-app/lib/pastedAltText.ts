import { MAX_ALT_TEXT_LENGTH } from "@/lib/altText";
import type { AltTextFor } from "@/lib/postRaw";

/**
 * A PICTURE COPIED FROM A WEB PAGE OFTEN BRINGS ITS OWN DESCRIPTION — OSO-1339.
 *
 * "Kopiér billede" in a browser puts the picture on the clipboard as a file
 * AND as `text/html` holding the `<img>` it came from, `alt` included. That
 * `alt` is the page author's text alternative, so it prefills the picture's
 * description field; the member still sees it and can change or clear it.
 *
 * PAIRED BY ORDER, AND ONLY WHEN THE COUNTS AGREE. The clipboard does not say
 * which `<img>` became which file, so one picture and one `<img>` is the safe
 * case (and the usual one), several of each in the same order the next. When
 * the counts differ there is no honest pairing, and a description on the wrong
 * picture is worse than none.
 *
 * `DOMParser` builds an inert document: nothing in it loads or runs.
 */
export function pastedAltTexts(html: string, files: readonly File[]): AltTextFor | undefined {
  const images = files.filter((f) => f.type.startsWith("image/"));
  if (images.length === 0) return undefined;
  const imgs = Array.from(new DOMParser().parseFromString(html, "text/html").images);
  if (imgs.length !== images.length) return undefined;
  const byFile = new Map<File, string>();
  images.forEach((file, i) => {
    const alt = (imgs[i]?.getAttribute("alt") ?? "").replace(/\s+/g, " ").trim();
    if (meaningfulAlt(alt)) byFile.set(file, alt.slice(0, MAX_ALT_TEXT_LENGTH));
  });
  return byFile.size > 0 ? (file) => byFile.get(file) : undefined;
}

/** Words pages put in `alt` that say nothing about the picture. */
const GENERIC = new Set(["image", "img", "billede", "photo", "foto", "picture", "pic", "logo", "icon", "ikon", "graphic", "grafik"]);

/**
 * WOULD THIS ALT TELL A LISTENER ANYTHING? Pages fill `alt` with the file's
 * name ("IMG_2034.jpg"), a number, or a placeholder word ("image"). Prefilled,
 * that is read out as if the member had written it, and it is worse than the
 * bare "Billede": the field is left empty instead, and is not sent.
 */
export function meaningfulAlt(alt: string): boolean {
  const text = alt.trim();
  if (!text) return false;
  if (GENERIC.has(text.toLowerCase())) return false;
  // A filename: ends in an image extension, or is a camera's name for a file.
  if (/\.(jpe?g|png|gif|webp|avif|svg|bmp|heic|heif|ico|tiff?)$/i.test(text)) return false;
  if (/^(img|dsc|dscn|pxl|photo|image|screenshot|skærmbillede)[\s_-]*\d[\w-]*$/i.test(text)) return false;
  // Only digits, underscores, dashes and spaces.
  if (/^[\d_\-\s]+$/.test(text)) return false;
  return true;
}

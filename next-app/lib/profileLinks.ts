import { locationHref } from "./locationHref";

/**
 * THE LINKS ON A PROFILE (OSO-1290) — the parts the web's profile
 * (app/profil/[id]/ProfileClient.tsx) and the app's
 * (mobile/src/profile/ProfileScreen.tsx) share: the editor's rows, what a
 * save sends, and what a link reads as.
 *
 * Mirrors `MAX_PROFILE_LINKS` in backend/src/schemas/user.ts, so "Tilføj
 * link" greys out at the number the server refuses past.
 */
export const MAX_PROFILE_LINKS = 10;
/** The server's own caps on an address and a title. */
export const PROFILE_LINK_URL_MAX = 500;
export const PROFILE_LINK_LABEL_MAX = 60;

export type ProfileLink = { url: string; label: string | null };

/** One row of the editor. `key` keeps a row's inputs on their row when one above is removed. */
export type ProfileLinkDraft = { key: string; url: string; label: string };

const newKey = () => Math.random().toString(36).slice(2);

export const emptyLinkDraft = (): ProfileLinkDraft => ({ key: newKey(), url: "", label: "" });

/** What the stored links open the editor as. */
export function linkDrafts(links: ProfileLink[] | undefined): ProfileLinkDraft[] {
  return (links ?? []).map((l) => ({ key: newKey(), url: l.url, label: l.label ?? "" }));
}

/**
 * What is wrong with a row, by the server's own rule, or `null`:
 *
 *   missing  a title with no address (dropping it on save would lose the title silently)
 *   invalid  not an http(s) address (a bare host is fine, it gets `https://`)
 *   tooLong  over the cap AS STORED: `URL` percent-encodes æøå and spaces and
 *            punycodes a non-ASCII host, so a 118-character address can be
 *            stored as 600. The server checks the stored form; so does this.
 *
 * A wholly empty row is not an error; a save drops it.
 */
export type LinkProblem = "missing" | "invalid" | "tooLong";
export function linkProblem(d: ProfileLinkDraft): LinkProblem | null {
  if (d.url.trim() === "") return d.label.trim() === "" ? null : "missing";
  const href = locationHref(d.url);
  if (href === null) return "invalid";
  return href.length > PROFILE_LINK_URL_MAX ? "tooLong" : null;
}

/** What a save sends: wholly empty rows dropped, a blank title as none. */
export function linksBody(drafts: ProfileLinkDraft[]): ProfileLink[] {
  return drafts
    .filter((d) => d.url.trim() !== "" || d.label.trim() !== "")
    .map((d) => ({ url: d.url.trim(), label: d.label.trim() || null }));
}

/**
 * Whether two lists say different things, link by link, in order. A save
 * sends `links` only when they do: an unrelated edit (the bio) never resends
 * the stored list, and an app newer than its server only meets the refusal of
 * an unknown field when links really were edited. A row opened from the
 * stored list carries the stored address, so an untouched list compares equal.
 */
export function linksDiffer(a: ProfileLink[], b: ProfileLink[]): boolean {
  return a.length !== b.length || a.some((x, i) => x.url !== b[i]!.url || x.label !== b[i]!.label);
}

/** A stored link as an address to open, or `null` to leave it out (read with the save's own rule). */
export const linkHref = (l: ProfileLink) => locationHref(l.url);

/**
 * A link without a title reads as its host and path, without the scheme,
 * "www." or a closing slash: `eksempel.dk/om-mig`. The screen shortens it
 * with an ellipsis if it does not fit.
 */
export function profileLinkText(url: string): string {
  try {
    const u = new URL(url);
    const rest = (u.pathname + u.search).replace(/\/$/, "");
    let text = u.hostname.replace(/^www\./, "") + rest;
    try {
      text = decodeURI(text);
    } catch {
      // A malformed escape stays as it is.
    }
    return text;
  } catch {
    return url;
  }
}

/**
 * The sites the app has a mark for, by domain (a subdomain counts:
 * `dk.linkedin.com`). Each value is an Ionicons `logo-*` name without its
 * prefix, which is the only icon set either client has marks in; the web has
 * none and draws its generic link icon for every link. A site not here gets
 * the generic icon in the app too.
 */
const BRANDS = {
  "linkedin.com": "linkedin",
  "instagram.com": "instagram",
  "facebook.com": "facebook",
  "fb.com": "facebook",
  "github.com": "github",
  "gitlab.com": "gitlab",
  "youtube.com": "youtube",
  "youtu.be": "youtube",
  "tiktok.com": "tiktok",
  "x.com": "x",
  "twitter.com": "x",
  "threads.net": "threads",
  "threads.com": "threads",
  "mastodon.social": "mastodon",
  "medium.com": "medium",
  "vimeo.com": "vimeo",
  "soundcloud.com": "soundcloud",
  "pinterest.com": "pinterest",
  "behance.net": "behance",
  "dribbble.com": "dribbble",
  "flickr.com": "flickr",
  "reddit.com": "reddit",
  "twitch.tv": "twitch",
  "discord.com": "discord",
  "discord.gg": "discord",
  "figma.com": "figma",
  "xing.com": "xing",
  "tumblr.com": "tumblr",
  "wordpress.com": "wordpress",
  "snapchat.com": "snapchat",
  "wa.me": "whatsapp",
  "whatsapp.com": "whatsapp",
} as const;

export type ProfileLinkBrand = (typeof BRANDS)[keyof typeof BRANDS];
const BRAND_BY_DOMAIN = new Map<string, ProfileLinkBrand>(Object.entries(BRANDS));

/** The site's mark for a link (see `BRANDS`), or `null` for the generic one. */
export function profileLinkBrand(url: string): ProfileLinkBrand | null {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return null;
  }
  for (let h = host; h.includes("."); h = h.slice(h.indexOf(".") + 1)) {
    const brand = BRAND_BY_DOMAIN.get(h);
    if (brand) return brand;
  }
  return null;
}

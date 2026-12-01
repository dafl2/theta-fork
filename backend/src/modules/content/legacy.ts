/**
 * THE COMPOSER COMPATIBILITY LAYER — and nothing else.
 *
 * The new data model says attachments are ROWS, `is_anonymous` is a COLUMN,
 * polls are ROWS, and a post has no generated title. The FRONTEND has not been
 * ported yet, and today it sends none of that: it sends one markdown blob with
 * upload tokens inlined, an HTML comment marking anonymity, a `[poll]` block,
 * and a UUID where a title would go.
 *
 * Everything in this file exists to translate that blob ONCE, AT WRITE TIME,
 * into the structured rows the rest of the system reads. Nothing here runs on
 * a read path, and nothing here re-derives structure from rendered HTML.
 *
 * WHY IT IS ALLOWED TO EXIST AT ALL (the standing rule): each translation
 * below has a named, live call site in `next-app`, so it is reproduced
 * deliberately and recorded as debt — not invented to make an unexplained
 * behaviour match. When the composer is updated to send `attachments`,
 * `is_anonymous` and `poll` as structured fields (all three are already
 * accepted by the routes), THIS WHOLE FILE IS DELETED.
 *
 *   attachment tokens  next-app/lib/postRaw.ts (buildPostBody/parsePostBody),
 *                      components/PostComposer.tsx:111,
 *                      components/PostEditor.tsx:52
 *   anonymous marker   components/PostComposer.tsx:127
 *   UUID title         components/PostComposer.tsx:118-122
 *   poll markdown      components/PollBuilder.tsx:185 (pollToMarkdown)
 */

/**
 * One union, defined in the module that decides which kind a file IS — a token
 * parsed here and an upload row classified there have to agree about the
 * vocabulary. See `attachmentKindFor` in `src/lib/mime.ts`.
 */
import type { AttachmentKind } from "../../lib/mime.ts";
export type { AttachmentKind };

export interface ParsedAttachment {
  kind: AttachmentKind;
  /** `upload://BASE62.ext` or a plain `/uploads/...` URL. */
  url: string;
  /** The filename segment of the alt text, when the composer supplied one. */
  name: string;
}

/**
 * Markdown links and embeds. Mirrors `next-app/lib/postRaw.ts#TOKEN_RE`
 * exactly, because the two have to agree about what counts as an attachment or
 * an edit round-trip silently moves text into the gallery (or back).
 */
const TOKEN_RE = /(!)?\[([^\]]*)\]\(([^()\s]+)\)/g;
const VIDEO_ALT = /\|\s*video\b/i;
const ATTACHMENT_ALT = /\|\s*attachment\b/i;
const AUDIO_EXT = /\.(mp3|wav|ogg|m4a|flac|aac)$/i;

function kindOf(embed: boolean, alt: string, url: string): AttachmentKind | null {
  if (embed) return VIDEO_ALT.test(alt) ? "video" : "image";
  // A plain link is an attachment only when it points at an upload; otherwise
  // it is a link the author wrote and must stay in the text.
  if (ATTACHMENT_ALT.test(alt) || url.startsWith("upload://")) {
    return AUDIO_EXT.test(alt.split("|")[0] ?? "") ? "audio" : "file";
  }
  return null;
}

/** Split a composer body into the text the author wrote and its attachments. */
export function splitAttachments(raw: string): {
  text: string;
  attachments: ParsedAttachment[];
} {
  const attachments: ParsedAttachment[] = [];
  const text = raw.replace(TOKEN_RE, (match, bang, alt: string, url: string) => {
    const kind = kindOf(Boolean(bang), alt, url);
    if (!kind) return match;
    attachments.push({ kind, url, name: (alt.split("|")[0] ?? "").trim() || url });
    return "";
  });
  return { text: tidy(text), attachments };
}

/** Collapse the whitespace the removed tokens left behind. */
function tidy(text: string): string {
  return text
    .replace(/[ \t]+$/gm, "")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/**
 * The inverse: rebuild the markdown blob `PostEditor` round-trips through
 * `parsePostBody` -> edit -> `buildPostBody`. Without it, opening the editor on
 * a post shows no attachments and saving drops them.
 */
export function joinAttachments(
  text: string,
  attachments: { kind: AttachmentKind; url: string; name: string }[],
): string {
  const body = text.trim();
  const tokens = attachments.map((a) => attachmentToken(a)).join("\n");
  if (!tokens) return body;
  return body ? `${body}\n${tokens}` : tokens;
}

function attachmentToken(a: {
  kind: AttachmentKind;
  url: string;
  name: string;
}): string {
  if (a.kind === "image") return `![${a.name}](${a.url})`;
  if (a.kind === "video") return `![${a.name}|video](${a.url})`;
  return `[${a.name}|attachment](${a.url})`;
}

/** `upload://BASE62.ext` -> the path the uploads endpoint serves it at. */
export function shortUrlToPath(url: string): string {
  return url.startsWith("upload://")
    ? `/uploads/short-url/${url.slice("upload://".length)}`
    : url;
}

/**
 * `upload://BASE62.ext` -> the upload's sha1.
 *
 * Discourse's short url is `base62(sha1.to_i(16))`, and `uploads.sha1` is
 * carried over verbatim by the data migration, so decoding it is how an
 * attachment token written by today's composer finds tomorrow's row. It is
 * pure arithmetic — no table, no guess — and it is the only reason this
 * backend has to know the scheme existed at all.
 *
 * THIS FILE USED TO CARRY ITS OWN COPY, WITH THE ALPHABET IN THE WRONG ORDER
 * (`0-9A-Za-z` instead of Discourse's `0-9a-zA-Z`). It passed its own tests
 * because they encoded and decoded with the same wrong table; against a real
 * Discourse token it decoded to a plausible sha1 that matches no upload, so
 * every attachment on an edited legacy post would have vanished without an
 * error. `src/lib/short-url.ts` is now the only implementation. Quirk U1.
 */
export { shortUrlToSha1 } from "../../lib/short-url.ts";

/* ------------------------------------------------------------- anonymity */

const ANON_MARKER = /\n*<!--\s*theta:anonymous\s*-->\s*$/;

/**
 * The composer appends `<!-- theta:anonymous -->` to the body because the old
 * backend had no other atomic way to say it — the `post_created` hook read it
 * back out. `is_anonymous` is a real column now, so the marker is consumed
 * here and never stored.
 */
export function extractAnonymousMarker(raw: string): {
  raw: string;
  anonymous: boolean;
} {
  if (!ANON_MARKER.test(raw)) return { raw, anonymous: false };
  return { raw: raw.replace(ANON_MARKER, "").trimEnd(), anonymous: true };
}

/* ----------------------------------------------------------------- title */

const UUID_TITLE =
  /^(post-)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{3,4}-[0-9a-f]{3,4}-[0-9a-f]{12}$/i;

/**
 * A title, or null.
 *
 * Discourse required every topic to have one, so the composer sends
 * `crypto.randomUUID()` when the author did not type a heading, and the plugin
 * kept the real heading in a separate `theta_display_title` custom field. The
 * UUID is not data; it is the shape of a constraint that no longer exists.
 * `next-app/components/PostCard.tsx:255` even guards against rendering one.
 */
export function realTitle(title: string | null | undefined): string | null {
  const trimmed = (title ?? "").trim();
  if (trimmed === "" || UUID_TITLE.test(trimmed)) return null;
  return trimmed;
}

/* ----------------------------------------------------------------- polls */

export interface ParsedPoll {
  name: string;
  type: string;
  votersVisible: boolean;
  options: string[];
}

const POLL_BLOCK = /\[poll([^\]]*)\]\s*\n([\s\S]*?)\n?\[\/poll\]/gi;

/**
 * Pull `[poll name="…" type="multiple" public="true"] * a * b [/poll]` out of a
 * composer body. The block is REMOVED from the text: the poll becomes rows and
 * the client renders it from `FeedItem.polls`, so leaving the markdown in the
 * body would render it twice (which is why the old serializer had a regex to
 * strip poll HTML back out again on every read).
 */
export function extractPolls(raw: string): { raw: string; polls: ParsedPoll[] } {
  const found: ParsedPoll[] = [];
  const stripped = raw.replace(POLL_BLOCK, (_match, attrs: string, body: string) => {
    const options = body
      .split("\n")
      .map((line) => line.replace(/^\s*[*-]\s+/, "").trim())
      .filter((line) => line !== "");
    if (options.length === 0) return "";
    found.push({
      name: attribute(attrs, "name") ?? "poll",
      type: attribute(attrs, "type") ?? "regular",
      votersVisible: attribute(attrs, "public") === "true",
      options,
    });
    return "";
  });
  return { raw: tidy(stripped), polls: found };
}

function attribute(attrs: string, key: string): string | null {
  const match = new RegExp(`${key}="([^"]*)"`).exec(attrs);
  return match?.[1] ?? null;
}

import type { ImportMedia, ImportMessage, ImportReaction, ImportThread, MediaKind } from "./types";

/**
 * THE CLASSIC FACEBOOK "DOWNLOAD YOUR INFORMATION" JSON — one folder per
 * thread under `messages/<bucket>/`, holding message_1.json … message_N.json
 * (each newest first) and the thread's photos/, videos/, … folders.
 *
 * The shape below was checked against a real 2026 export. There is no
 * message `type` field: a call record, an unsent message and a "X left the
 * group." line all look like ordinary messages, so each is recognised by
 * what it carries.
 */

interface FbMedia {
  uri?: string;
}

interface FbMessage {
  sender_name?: string;
  timestamp_ms?: number;
  content?: string;
  photos?: FbMedia[];
  gifs?: FbMedia[];
  videos?: FbMedia[];
  audio_files?: FbMedia[];
  files?: FbMedia[];
  /** Read only to be dropped — see mapMessage. */
  sticker?: { uri?: string };
  share?: { link?: string };
  reactions?: { reaction?: string; actor?: string }[];
  call_duration?: number;
  is_unsent?: boolean;
}

export interface FbFile {
  participants?: { name?: string }[];
  messages?: FbMessage[];
  title?: string;
}

const utf8Strict = new TextDecoder("utf-8", { fatal: true });

/**
 * What a message with no sender is attributed to. Facebook itself shows a
 * deleted account as "Facebook user", so every such person is one name — and
 * one claim link — in an import, which is as much as the export can tell apart.
 */
export const UNKNOWN_SENDER = "Facebook user";

/**
 * Meta writes every string as its UTF-8 bytes read back as latin-1, so "æ"
 * arrives as "Ã¦" and 👍 as four control-ish characters. Undoing that is
 * re-reading the code units as bytes. A string with any character above
 * 0xFF cannot be mojibake of this kind, and one whose bytes are not valid
 * UTF-8 was genuine latin-1 text — both are returned as they are, which also
 * makes this safe to run on text that was never mangled.
 */
export function fixMojibake(s: string): string {
  const bytes = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c > 0xff) return s;
    bytes[i] = c;
  }
  try {
    return utf8Strict.decode(bytes);
  } catch {
    return s;
  }
}

/**
 * GROUP EVENTS, CALLS AND FRIENDSHIP NOTICES that Facebook stores as chat
 * text. Each pattern must match the WHOLE message, so "I left the group chat
 * open" stays a message — a dropped real message is worse than a kept
 * system line, which the admin can still see and live with.
 *
 * The Danish ones are best-effort: no Danish-language export has been seen.
 */
/**
 * WHO DID IT: one to five capitalised words ("Anna Testesen", "Søren Ø. Kjær"),
 * or the two impersonal subjects Messenger uses. Not `.+`: "I think Mads left
 * the group." is somebody talking, and its subject is not a name.
 */
const N = "(?:You|Du|A contact|Nogen|\\p{Lu}[\\p{L}'’.-]*(?: \\p{Lu}[\\p{L}'’.-]*){0,4})";
const line = (pattern: string) => new RegExp(`^${pattern}$`, "u");

const SYSTEM_LINES: RegExp[] = [
  `${N} left the group\\.`,
  `${N} added .+ to the group\\.`,
  `${N} created the group\\.`,
  `${N} named the group .+\\.`,
  `${N} changed the group photo\\.`,
  `${N} removed .+ from the group\\.`,
  `${N} joined the (?:video|audio) call\\.`,
  `${N} started (?:a|a video|an audio) call\\.`,
  `(?:The|${N}) video call ended\\.`,
  `${N}['’]re now friends with .+\\.`,
  `${N} set the nickname for .+ to .+\\.`,
  `${N} set your nickname to .+\\.`,
  `${N} cleared the nickname for .+\\.`,
  `${N} changed the theme to .+\\.`,
  `${N} set the emoji to .+\\.`,
  `${N} changed the chat theme\\.`,
  `${N} (?:un)?pinned a message\\.`,
  `${N} reacted .+ to your message\\.?`,
  `${N} missed your call\\.`,
  `You missed a call from .+\\.`,
  `${N} forlod gruppen\\.`,
  `${N} tilføjede .+ til gruppen\\.`,
  `${N} oprettede gruppen\\.`,
  `${N} navngav gruppen .+\\.`,
  `${N} ændrede gruppens billede\\.`,
  `${N} fjernede .+ fra gruppen\\.`,
  `${N} deltog i videoopkaldet\\.`,
  `${N} startede et videoopkald\\.`,
  `Videoopkaldet sluttede\\.`,
  `(?:I|${N} og ${N}) er nu venner på Facebook\\.?`,
  `${N} reagerede med .+ på (?:din|en) besked\\.?`,
].map(line);

/** The placeholder for an attachment the export lost — a line only when nothing came with it. */
const LOST_ATTACHMENT: RegExp[] = [`${N} sent an attachment\\.`, `${N} sendte en vedhæftet fil\\.`].map(line);

export function isSystemLine(text: string, hasMedia: boolean): boolean {
  return SYSTEM_LINES.some((r) => r.test(text)) || (!hasMedia && LOST_ATTACHMENT.some((r) => r.test(text)));
}

/**
 * Current exports write `uri` from the zip root. Older ones wrote it from the
 * `messages/` folder's parent, which was the root then too — but resolving
 * against the JSON's own prefix keeps such a zip readable if it was nested.
 */
function resolveUri(uri: string, prefix: string): string {
  return prefix && uri.startsWith("messages/") ? prefix + uri : uri;
}

function mapMessage(m: FbMessage, prefix: string): ImportMessage | null {
  if (m.is_unsent || m.call_duration !== undefined) return null;
  if (typeof m.timestamp_ms !== "number") return null;

  // Stickers are dropped on purpose: they are Meta's artwork, not the member's.
  const media: ImportMedia[] = [];
  const add = (list: FbMedia[] | undefined, kind: MediaKind) => {
    for (const x of list ?? []) if (x.uri) media.push({ path: resolveUri(x.uri, prefix), kind });
  };
  add(m.photos, "image");
  add(m.gifs, "image");
  add(m.videos, "video");
  add(m.audio_files, "audio");
  add(m.files, "file");

  let text = m.content ? fixMojibake(m.content) : null;
  if (text && isSystemLine(text, media.length > 0)) return null;
  const link = m.share?.link;
  if (link && !text?.includes(link)) text = text ? `${text}\n${link}` : link;
  if (!text && media.length === 0) return null;

  const reactions: ImportReaction[] = (m.reactions ?? [])
    .filter((r) => r.actor && r.reaction)
    .map((r) => ({ actor: fixMojibake(r.actor!), emoji: emojiForm(fixMojibake(r.reaction!)) }));

  return { sender: fixMojibake(m.sender_name || UNKNOWN_SENDER), sentAt: m.timestamp_ms, text, media, reactions };
}

/**
 * `files` in message_1 … message_N order, each with its path (for the uri
 * prefix). `key` is the thread folder path.
 */
export function parseFacebookThread(key: string, files: { path: string; json: FbFile }[]): ImportThread {
  const prefix = /^(.*?)messages\//.exec(key)?.[1] ?? "";
  const first = files[0]?.json ?? {};
  const participants = (first.participants ?? []).map((p) => fixMojibake(p.name ?? "")).filter(Boolean);

  // Newest first in every file and message_1 newest of all, so reversing the
  // concatenation gives chronological order with ties in their original
  // order — which the stable sort then keeps, while fixing any file that
  // breaks the convention.
  const messages = files
    .flatMap((f) => f.json.messages ?? [])
    .reverse()
    .map((m) => mapMessage(m, prefix))
    .filter((m): m is ImportMessage => m !== null)
    .sort((a, b) => a.sentAt - b.sentAt);

  return {
    source: "facebook",
    key,
    title: fixMojibake(first.title ?? "") || participants.join(", "),
    participants,
    messages,
  };
}

/**
 * Messenger writes its heart as a bare U+2764 — the TEXT character, drawn as a
 * black ❤ — where Theta's heart (`lib/reactions.ts`) is U+2764 U+FE0F. A lone
 * pictograph without emoji presentation gets the selector, so it draws as the
 * emoji and joins the same pill as a heart given in Theta. One that already
 * has emoji presentation (👍) is left alone: a redundant FE0F would be a
 * second pill of its own (`emojiCatalog.test.ts`).
 */
export function emojiForm(emoji: string): string {
  return /^\p{Extended_Pictographic}$/u.test(emoji) && !/\p{Emoji_Presentation}/u.test(emoji)
    ? `${emoji}\uFE0F`
    : emoji;
}

import type { ImportItem } from "./api";
import type { EntryIndex } from "./lib/threads";
import type { ImportThread, MediaKind } from "./lib/types";

/**
 * WHAT AN IMPORT WILL SEND — decided in the browser, before anything leaves it.
 *
 * A file is sent only if the admin kept its kind, the export actually holds it
 * (Meta leaves some out, and a part the admin did not pick holds the rest), and
 * the server will take it: an allowed extension, under that class's size cap.
 * Everything else is listed as skipped, with why, so the preview can say so.
 * A message whose file is skipped is still imported — with its text.
 *
 * AND EVERY MESSAGE FITS THE SERVER'S SHAPE (backend schemas.ts): one item
 * the server refuses fails its whole batch, every time it is sent, so the
 * import could never finish. Over-long text and names are cut, a fractional
 * timestamp rounded, and a message from an impossible date (before 2004, or
 * in the future) left out and counted.
 */

export interface UploadLimits {
  authorizedExtensions: string[];
  /** Files the server treats as video whatever Facebook called them (a voice message is an .mp4). */
  videoExtensions: string[];
  maxImageSizeKb: number;
  maxVideoSizeKb: number;
  maxAttachmentSizeKb: number;
}

/** The server's limits on one staged message (backend/src/experiments/messenger-import/schemas.ts). */
const MAX_TEXT = 20_000;
const MAX_NAME = 200;
const MAX_EMOJI = 64;
const MAX_MEDIA = 100;
const MAX_REACTIONS = 500;
const EARLIEST = Date.UTC(2004, 0, 1);

export interface PlannedFile {
  path: string;
  kind: MediaKind;
  size: number;
}

export type SkipReason = "notKept" | "missing" | "type" | "size";

export interface Plan {
  items: ImportItem[];
  files: PlannedFile[];
  skipped: { path: string; reason: SkipReason }[];
  bytes: number;
  /** Every sender and reactor, once each. */
  authors: string[];
  /** Messages left out because their date cannot be real. */
  undated: number;
}

export const extensionOf = (path: string) => path.slice(path.lastIndexOf(".") + 1).toLowerCase();

function capKb(path: string, kind: MediaKind, limits: UploadLimits): number {
  if (limits.videoExtensions.includes(extensionOf(path))) return limits.maxVideoSizeKb;
  if (kind === "image") return limits.maxImageSizeKb;
  return limits.maxAttachmentSizeKb;
}

export function planImport(
  thread: ImportThread,
  index: EntryIndex,
  kept: ReadonlySet<MediaKind>,
  limits: UploadLimits,
  /**
   * Files the draft already has. One counts as present even when the zip part
   * holding it was not picked this visit — it is on the server, and leaving it
   * out would cut it from its message on this send.
   */
  uploaded: ReadonlySet<string> = new Set(),
): Plan {
  const allowed = new Set(limits.authorizedExtensions.map((e) => e.toLowerCase()));
  const verdicts = new Map<string, SkipReason | PlannedFile>();
  const judge = (path: string, kind: MediaKind): SkipReason | PlannedFile => {
    const entry = index.get(path)?.entry;
    if (!kept.has(kind)) return "notKept";
    if (uploaded.has(path)) return { path, kind, size: entry?.size ?? 0 };
    if (!entry) return "missing";
    if (!allowed.has(extensionOf(path))) return "type";
    if (entry.size > capKb(path, kind, limits) * 1024) return "size";
    return { path, kind, size: entry.size };
  };

  const names = new Set<string>();
  const latest = Date.now() + 86_400_000;
  const dated = thread.messages
    .map((m) => ({ ...m, sentAt: Math.round(m.sentAt) }))
    .filter((m) => m.sentAt >= EARLIEST && m.sentAt <= latest);
  const name = (s: string) => s.slice(0, MAX_NAME);
  const items = dated.map((m, idx) => {
    const reactions = m.reactions
      .slice(0, MAX_REACTIONS)
      .map((r) => ({ actor: name(r.actor), emoji: r.emoji.slice(0, MAX_EMOJI) }));
    names.add(name(m.sender));
    for (const r of reactions) names.add(r.actor);
    const media = m.media
      .filter((media) => {
        let verdict = verdicts.get(media.path);
        if (!verdict) verdicts.set(media.path, (verdict = judge(media.path, media.kind)));
        return typeof verdict !== "string";
      })
      .slice(0, MAX_MEDIA);
    return { idx, sender: name(m.sender), sentAt: m.sentAt, text: m.text?.slice(0, MAX_TEXT) ?? null, media, reactions };
  });

  const files: PlannedFile[] = [];
  const skipped: Plan["skipped"] = [];
  for (const [path, verdict] of verdicts) {
    if (typeof verdict === "string") skipped.push({ path, reason: verdict });
    else files.push(verdict);
  }
  return {
    items,
    files,
    skipped,
    bytes: files.reduce((sum, f) => sum + f.size, 0),
    authors: [...names].sort((a, b) => a.localeCompare(b, "da")),
    undated: thread.messages.length - dated.length,
  };
}

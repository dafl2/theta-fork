// SHARED WITH THE NATIVE APP (mobile/ imports this file as it is): no React,
// no Next, nothing from node_modules, no "@/" imports.

export type AttachmentKind = "image" | "video" | "audio" | "file";

/**
 * The mark before a kind's name where a message with no words is quoted or
 * previewed ("📷 Billede", "🎵 Lyd"): a reply bar, a quote in a bubble, a
 * message request. It said "📷 Billede" for every file, a sound clip
 * included (Thea, 2026-11-30).
 */
export const ATTACHMENT_MARK: Record<AttachmentKind, string> = { image: "📷", video: "🎬", audio: "🎵", file: "📎" };

/** "📷 Billede" from the kind and its name in the reader's language; nothing for no attachment. */
export function attachmentLabel(kind: AttachmentKind | null | undefined, name: (kind: AttachmentKind) => string): string {
  return kind ? `${ATTACHMENT_MARK[kind]} ${name(kind)}` : "";
}

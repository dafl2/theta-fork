import type { Block, Inline } from "./types";

/*
 * Reading a body as text. Pure (no React Native), so the fixtures can use it
 * without pulling in the renderer; blocks.tsx re-exports it.
 */

function inlineText(nodes: Inline[] | undefined): string {
  if (!Array.isArray(nodes)) return "";
  return nodes
    .map((n) => {
      const u = n as { type: string; text?: unknown; content?: Inline[]; name?: string; shortcode?: string };
      if (u.type === "mention") return `@${u.name}`;
      if (u.type === "emoji") return `:${u.shortcode}:`;
      if (u.type === "break") return "\n";
      if (typeof u.text === "string") return u.text;
      return inlineText(u.content);
    })
    .join("");
}

/** The same on one line: a group's description in a list row, never its markdown (OSO-1226). */
export function plainLine(list: Block[] | null | undefined): string {
  return plainText(list).replace(/\s+/g, " ").trim();
}

/** The body as plain text: what "copy" copies, the fold measures and VoiceOver reads. */
export function plainText(list: Block[] | null | undefined): string {
  if (!Array.isArray(list)) return "";
  return list
    .map((b) => {
      const u = b as { type: string; content?: Inline[]; blocks?: Block[]; items?: Block[][]; ordered?: boolean; start?: number; text?: string };
      if (u.type === "list") return (u.items ?? []).map((item, i) => `${u.ordered ? `${(u.start ?? 1) + i}.` : "•"} ${plainText(item)}`).join("\n");
      if (u.type === "code") return u.text ?? "";
      if (Array.isArray(u.blocks)) return plainText(u.blocks);
      return inlineText(u.content);
    })
    .filter(Boolean)
    .join("\n\n");
}

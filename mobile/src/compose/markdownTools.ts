/**
 * The post composer's formatting row (OSO-1226), as text: the body is a plain
 * TextInput holding markdown, so a heading, a list item, a link or bold is the
 * markdown for it, written at the selection. Pure, so
 * `scripts/check-markdown-tools.cjs` can pin it without a renderer.
 */

export type MarkdownTool = "heading" | "bullet" | "numbered" | "bold" | "italic" | "link";
export type Selection = { start: number; end: number };

/**
 * The row's buttons, in order: the tool, its glyph (or `icon:` name), its
 * label's key in the compose messages. The post composer's and the event
 * form's (src/events/MarkdownField.tsx).
 */
export const FORMAT_TOOLS = [
  ["heading", "H", "heading"], // i18n-ignore: glyphs, named by their labels
  ["bullet", "icon:list-outline", "bulletList"],
  ["numbered", "1.", "numberedList"],
  ["bold", "B", "bold"],
  ["italic", "I", "italic"],
  ["link", "icon:link-outline", "link"],
] as const satisfies readonly (readonly [MarkdownTool, string, string])[];

const LINE_PREFIX = { heading: "## ", bullet: "- ", numbered: "1. " } as const;
/** Any marker a line can already start with, so one replaces the other. */
const ANY_PREFIX = /^(?:## |[-*+] |\d{1,9}[.)] )/;

/**
 * `tool` applied to `text` at `sel`: the new text, and the selection to put
 * back. A line tool marks the selection's first line, and pressed on a line
 * that already has that marker takes it off. Bold and italic wrap the
 * selection. A link wraps it as the link's text (or `placeholder` when nothing
 * is selected) and selects the address, ready for a paste.
 */
export function applyMarkdown(text: string, sel: Selection, tool: MarkdownTool, placeholder: string): { text: string; sel: Selection } {
  const { start, end } = sel;
  if (tool === "heading" || tool === "bullet" || tool === "numbered") {
    const prefix = LINE_PREFIX[tool];
    // Not `lastIndexOf("\n", -1)`: a negative start is read as 0, and a body
    // opening with "\n" would put the caret at 0 on its second line.
    const line = start === 0 ? 0 : text.lastIndexOf("\n", start - 1) + 1;
    const existing = ANY_PREFIX.exec(text.slice(line))?.[0] ?? "";
    // The same kind of marker comes off, whatever its number or bullet; a
    // numbered line under a numbered item takes the next number (OSO-1291).
    const added = markerKind(existing) === tool ? "" : tool === "numbered" ? numberAfter(text, line) : prefix;
    const shift = added.length - existing.length;
    const at = (i: number) => Math.max(line + added.length, i + shift);
    return { text: text.slice(0, line) + added + text.slice(line + existing.length), sel: { start: at(start), end: at(end) } };
  }
  const chosen = text.slice(start, end);
  if (tool === "link") {
    const label = chosen || placeholder;
    const url = start + label.length + 3; // "[" + label + "]("
    return { text: `${text.slice(0, start)}[${label}](https://)${text.slice(end)}`, sel: { start: url, end: url + 8 } };
  }
  const mark = tool === "bold" ? "**" : "*";
  return { text: text.slice(0, start) + mark + chosen + mark + text.slice(end), sel: { start: start + mark.length, end: end + mark.length } };
}

const markerKind = (marker: string) => (!marker ? null : marker.startsWith("#") ? "heading" : /\d/.test(marker) ? "numbered" : "bullet");

/** A list item's marker, with its number and delimiter when it has one. */
const ITEM = /^(?:[-*+]|(\d{1,9})([.)])) /;

/** The marker for a numbered line starting at `line`: one on from the item above, or "1. ". */
function numberAfter(text: string, line: number): string {
  if (line === 0) return LINE_PREFIX.numbered;
  const above = ITEM.exec(text.slice(text.lastIndexOf("\n", line - 2) + 1, line - 1));
  return above?.[1] ? `${Number(above[1]) + 1}${above[2]} ` : LINE_PREFIX.numbered;
}

/**
 * ENTER IN A LIST ITEM (OSO-1291), as the web's editor does it: `next` is
 * `prev` with a new line typed at `caret`. In an item, the new line starts the
 * next item, numbered on, holding what followed the caret; in an EMPTY item
 * the list ends there, the item taken off, spaces and all. Null when the new
 * line is not one typed in an item: the text stays as typed. `caret` is where it stood
 * when the line was typed, or already just past it: the text and the
 * selection events may come in either order.
 */
export function continueList(prev: string, next: string, caret: number): { text: string; caret: number } | null {
  if (next.length !== prev.length + 1) return null;
  const at = [caret, caret - 1].find((i) => i >= 0 && i <= prev.length && next === `${prev.slice(0, i)}\n${prev.slice(i)}`);
  if (at === undefined) return null;
  const start = at === 0 ? 0 : prev.lastIndexOf("\n", at - 1) + 1;
  const item = ITEM.exec(prev.slice(start));
  if (!item || at < start + item[0].length) return null;
  const end = prev.indexOf("\n", at);
  if (!prev.slice(start + item[0].length, end < 0 ? undefined : end).trim()) {
    return { text: prev.slice(0, start) + (end < 0 ? "" : prev.slice(end)), caret: start };
  }
  const marker = item[1] ? `${Number(item[1]) + 1}${item[2]} ` : item[0];
  return { text: `${prev.slice(0, at)}\n${marker}${prev.slice(at)}`, caret: at + 1 + marker.length };
}

/**
 * HOW THE MARKDOWN LOOKS WHILE IT IS TYPED: a flag per character, so the field
 * can draw bold as bold, a heading big and a link's text as a link, with the
 * marks themselves (`**`, `## `, `](address)`) faint. The text stays the
 * markdown it is: nothing is hidden or moved, only coloured and weighted.
 * The field of a binary without the rich-text box (src/compose/RichField.tsx, OSO-1297).
 */
export const LOOK = { mark: 1, bold: 2, italic: 4, heading: 8, link: 16 } as const;

const LINE_MARK = /^(#{1,6} |[-*+] |\d{1,9}[.)] )/;
// A link, then bold, then italic: the first that matches at a place wins.
const INLINE = /\[([^\]\n]+)\]\(([^)\s]*)\)|\*\*([^\s*](?:[^\n]*?[^\s*])?)\*\*|\*([^\s*](?:[^\n*]*?[^\s*])?)\*/g;

export function markdownLook(text: string): number[] {
  const look = new Array<number>(text.length).fill(0);
  const paint = (from: number, to: number, flag: number) => {
    for (let i = from; i < to; i++) look[i] |= flag;
  };
  let start = 0;
  for (const line of text.split("\n")) {
    const prefix = LINE_MARK.exec(line)?.[0] ?? "";
    paint(start, start + prefix.length, LOOK.mark);
    if (prefix.startsWith("#")) paint(start + prefix.length, start + line.length, LOOK.heading);
    INLINE.lastIndex = prefix.length;
    for (let m = INLINE.exec(line); m; m = INLINE.exec(line)) {
      const at = start + m.index;
      const end = at + m[0].length;
      if (m[1] !== undefined) {
        const label = at + 1 + m[1].length;
        paint(at, at + 1, LOOK.mark);
        paint(at + 1, label, LOOK.link);
        paint(label, end, LOOK.mark);
      } else {
        const w = m[3] !== undefined ? 2 : 1;
        paint(at, at + w, LOOK.mark);
        paint(at + w, end - w, w === 2 ? LOOK.bold : LOOK.italic);
        paint(end - w, end, LOOK.mark);
      }
    }
    start += line.length + 1;
  }
  return look;
}

/** `text` cut where its look changes; `extra` adds flags of the caller's own (a mention's), per character. */
export function lookRuns(text: string, look: number[], extra?: number[]): { text: string; look: number }[] {
  const runs: { text: string; look: number }[] = [];
  for (let i = 0; i < text.length; i++) {
    const f = look[i] | (extra?.[i] ?? 0);
    const last = runs[runs.length - 1];
    if (last && last.look === f) last.text += text[i];
    else runs.push({ text: text[i], look: f });
  }
  return runs;
}

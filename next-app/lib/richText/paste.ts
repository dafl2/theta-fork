import type { CustomEmoji } from "@/lib/api/emojis";
import { getTextRepresentation, setCaretOffsetInText } from "@/lib/contentEditable";
import { CUSTOM_SHORTCODE_TOKEN_RE } from "@/lib/emoji/shortcode";
import { customEmojiImg, renderTextIntoEditor, SAFE_HREF_RE, serializeEditorToRaw, type MentionLabels } from "./editorDom";

/**
 * A paste that brings headings or lists goes in AS MARKDOWN: the text before
 * the caret, the paste and the text after it are serialized, joined a blank
 * line apart and drawn again. Dropping the fragment into the DOM instead
 * would put a list wherever the caret was, inside a bold run or a list item,
 * which is a shape the serializer cannot write. The chips already in the box
 * keep their names (their labels are read off them), and the caret lands
 * after the pasted text.
 */
export function pasteBlocks(
  root: HTMLElement,
  range: Range,
  fragment: DocumentFragment,
  emojisByShortcode: Map<string, CustomEmoji>,
  mentionLabels: MentionLabels
): void {
  const raw = (content: DocumentFragment) => {
    const div = document.createElement("div");
    div.appendChild(content);
    return serializeEditorToRaw(div);
  };
  const head = document.createRange();
  head.setStart(root, 0);
  head.setEnd(range.startContainer, range.startOffset);
  const tail = document.createRange();
  tail.setStart(range.endContainer, range.endOffset);
  tail.setEnd(root, root.childNodes.length);

  const labels = new Map(mentionLabels);
  for (const chip of Array.from(root.querySelectorAll<HTMLElement>(".theta-mention"))) {
    const label = (chip.textContent ?? "").replace(/^@/, "");
    const token = chip.dataset.userId ?? "alle";
    if (label.length > (labels.get(token)?.length ?? 0)) labels.set(token, label);
  }
  const upToCaret = [raw(head.cloneContents()).trimEnd(), raw(fragment).trim()].filter(Boolean).join("\n\n");
  const after = raw(tail.cloneContents()).trimStart();
  renderTextIntoEditor(root, [upToCaret, after].filter(Boolean).join("\n\n"), emojisByShortcode, labels, true);
  const measure = document.createElement("div");
  renderTextIntoEditor(measure, upToCaret, emojisByShortcode, labels, true);
  setCaretOffsetInText(root, getTextRepresentation(measure).length);
}

/**
 * A PASTED `:shortcode:` OF ONE OF THE GROUP'S OWN EMOJI GOES IN AS THAT EMOJI
 * (OSO-1414). Copying a custom emoji puts its `:alert:` on the clipboard as
 * text (the image's alt), and pasting it used to leave the code in the box.
 * Every text node of the fragment is read for tokens the group knows, the
 * same rule the editor draws a saved draft by; an unknown code stays text.
 */
export function pastedCustomEmojis(fragment: DocumentFragment, emojisByShortcode: Map<string, CustomEmoji>): void {
  if (emojisByShortcode.size === 0) return;
  const walker = document.createTreeWalker(fragment, NodeFilter.SHOW_TEXT);
  const texts: Text[] = [];
  while (walker.nextNode()) texts.push(walker.currentNode as Text);
  for (const node of texts) {
    const parts: (string | Node)[] = [];
    let last = 0;
    for (const m of node.data.matchAll(CUSTOM_SHORTCODE_TOKEN_RE)) {
      const emoji = emojisByShortcode.get(m[1]!);
      if (!emoji) continue;
      parts.push(node.data.slice(last, m.index), customEmojiImg(emoji));
      last = m.index + m[0].length;
    }
    if (last === 0) continue;
    parts.push(node.data.slice(last));
    node.replaceWith(...parts.filter((part) => part !== ""));
  }
}

/**
 * PASTED HTML, KEPT TO WHAT THE EDITOR CAN HOLD (OSO-1226).
 *
 * Text copied out of Word or Google Docs arrives as `text/html` as well as
 * plain text. The plain text alone (all a paste used to read) loses the
 * headings, the lists and the bold an event description was written with.
 * This walks the HTML and rebuilds it from the editor's own elements:
 * headings become an <h2>, lists stay lists, bold/italic/underline and links
 * stay, paragraphs are a blank line apart. Everything else (fonts, colours,
 * tables, images) is dropped to its text. With `blocks` off (comments,
 * messages) headings and list items are plain lines.
 *
 * Neither source marks its formatting the obvious way:
 *  - Google Docs wraps the WHOLE clipboard in `<b style="font-weight:normal">`
 *    and sets bold and italic as `font-weight:700` / `font-style:italic` on
 *    spans, so a <b> is read through its style and a span is read at all.
 *  - Word (desktop) has no list elements: an item is a
 *    `<p class="MsoListParagraph…">` whose bullet or number is literal text in
 *    a `mso-list:Ignore` span, which is how its kind is told and then dropped.
 */
export function pastedHtmlToEditor(html: string, blocks: boolean): DocumentFragment {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const out = document.createDocumentFragment();
  /** Line breaks owed at the root before the next text: 1 a line, 2 a paragraph. */
  let breaks = 0;
  const owe = (n: number) => (breaks = Math.max(breaks, n));
  /** Lines-only mode: how many list items the walk is inside, and whether the
   *  last thing written at the root is an item's marker still waiting for its text. */
  let inItem = 0;
  let afterMarker = false;

  /** Where text goes next: an open heading or item, else the root after any breaks owed. */
  const into = (container: Node): Node => {
    if (container !== out) return container;
    const last = out.lastChild;
    if (last && !/^(H2|UL|OL)$/.test(last.nodeName)) {
      for (let i = 0; i < Math.min(breaks, 2); i++) out.appendChild(document.createElement("br"));
    }
    breaks = 0;
    return out;
  };

  const block = (tag: "h2" | "li", ordered: boolean): HTMLElement => {
    breaks = 0;
    const el = document.createElement(tag);
    if (tag === "h2") return out.appendChild(el);
    const listTag = ordered ? "OL" : "UL";
    const list = out.lastChild?.nodeName === listTag ? out.lastChild : out.appendChild(document.createElement(listTag));
    return list.appendChild(el);
  };

  /** `container`, with a line break after any text it holds already (in a heading, a space). */
  const separated = (container: Node): Node => {
    if (container.textContent?.trim() && container.lastChild?.nodeName !== "BR") {
      container.appendChild(document.createElement("br"));
    }
    return container;
  };

  const walk = (node: Node, container: Node, marks: Set<string>, ordered: boolean): void => {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").replace(/[\s ]+/g, " ");
      // Whitespace that starts a line, or sits between blocks, is the
      // source's indentation, not content.
      const prev = container === out && breaks > 0 ? null : container.lastChild;
      if (text.trim() === "" && (!prev || /^(BR|H2|UL|OL)$/.test(prev.nodeName))) return;
      into(container).appendChild(document.createTextNode(text));
      afterMarker = false;
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const tag = el.tagName;
    const style = (el.getAttribute("style") ?? "").toLowerCase().replace(/\s/g, "");
    // A group's emoji (a post's `theta-emoji`, the composer's own) is its
    // `:code:`, which `pastedCustomEmojis` turns back into the emoji.
    if (tag === "IMG" && /\btheta-(inline-)?emoji\b/.test(el.className) && /^:[\w-]+:$/.test(el.getAttribute("alt") ?? "")) {
      into(container).appendChild(document.createTextNode(el.getAttribute("alt")!));
      return;
    }
    if (/^(SCRIPT|STYLE|HEAD|TITLE|META|TEMPLATE|IMG)$/.test(tag) || style.includes("mso-list:ignore")) return;
    const children = (c: Node, m = marks, o = ordered) => el.childNodes.forEach((child) => walk(child, c, m, o));

    if (tag === "BR") {
      if (container === out) breaks++;
      else container.appendChild(document.createElement("br"));
      return;
    }
    // Word marks a list paragraph by its class, and always by its style.
    const wordItem = tag === "P" && (/MsoListParagraph/i.test(el.className) || /mso-list:l\d/.test(style));
    if (/^H[1-6]$/.test(tag) || tag === "LI" || wordItem) {
      // An item of a list nested in an item is an item of its own, which the
      // serializer writes as the next line of the outer list (it flattens).
      if (/^(UL|OL)$/.test(container.nodeName)) return children(container.appendChild(document.createElement("li")));
      if (container !== out) return children(separated(container));
      if (!blocks) {
        owe(tag === "LI" || wordItem ? 1 : 2);
        // The item's marker goes in as text, or a numbered list arrives as bare
        // lines: an <ol>'s numbers are drawn by the browser, not in the HTML
        // (a list copied out of Slack lost all of them), and Word's literal
        // glyph is in the `mso-list:Ignore` span the walk skips.
        const marker = tag === "LI" ? itemMarker(el) : wordItem ? wordMarker(el) : "";
        if (marker) {
          into(out).appendChild(document.createTextNode(marker));
          afterMarker = true;
        }
        inItem++;
        children(out);
        inItem--;
        afterMarker = false;
        owe(tag === "LI" || wordItem ? 1 : 2);
        return;
      }
      const isOrdered = wordItem
        ? /^\s*\w{1,4}[.)]/.test(el.querySelector("[style*='mso-list']")?.textContent ?? "")
        : ordered;
      return children(block(tag === "LI" || wordItem ? "li" : "h2", isOrdered));
    }
    if (tag === "UL" || tag === "OL") {
      // Nested in an item: a list in that item, so its items stay items.
      const nested = blocks && container.nodeName === "LI";
      return children(nested ? container.appendChild(document.createElement(tag)) : container, marks, tag === "OL");
    }
    // A table's cells are a space apart rather than glued; its rows are paragraphs, below.
    if (/^T[DH]$/.test(tag) && el.previousElementSibling) {
      const row = into(container);
      if (!/\s$/.test(row.textContent ?? "")) row.appendChild(document.createTextNode(" "));
    }
    if (/^(P|DIV|BLOCKQUOTE|SECTION|ARTICLE|HEADER|FOOTER|TABLE|TR|PRE)$/.test(tag)) {
      // Inside a heading or an item (Docs puts a <p> in every <li>) it is
      // that block's text, on a line of its own after any text before it.
      if (container !== out) return children(separated(container));
      // A paragraph in an item (lines-only) is that item's line, so it starts
      // on the marker and ends with a line break, not a blank line.
      const gap = inItem > 0 ? 1 : 2;
      if (!afterMarker) owe(gap);
      children(out);
      owe(gap);
      return;
    }

    // Inline: the marks this element adds, by its tag or (Docs) its style.
    const bold =
      (/^(B|STRONG)$/.test(tag) && !/font-weight:(normal|[1-5]00)/.test(style)) || /font-weight:(bold|[6-9]00)/.test(style);
    const italic = /^(I|EM)$/.test(tag) || style.includes("font-style:italic");
    const underline = /^(U|INS)$/.test(tag) || /text-decoration[a-z-]*:[^;]*underline/.test(style);
    const href = tag === "A" ? (el.getAttribute("href") ?? "") : "";
    const link = SAFE_HREF_RE.test(href) && !marks.has("a") && el.textContent?.trim() !== href;

    let target = container;
    const next = new Set(marks);
    for (const [on, mark] of [[bold, "strong"], [italic, "em"], [underline, "u"], [link, "a"]] as const) {
      if (!on || marks.has(mark)) continue;
      const wrapper = document.createElement(mark);
      if (mark === "a") wrapper.setAttribute("href", href);
      target = into(target).appendChild(wrapper);
      next.add(mark);
    }
    children(target, next);
  };

  doc.body.childNodes.forEach((child) => walk(child, out, new Set(), false));
  return out;
}

/** "3. " for the third item of an <ol> (counting from its `start`), else "- ". */
function itemMarker(li: HTMLElement): string {
  const list = li.parentElement;
  if (list?.tagName !== "OL") return "- ";
  const start = Number.parseInt(list.getAttribute("start") ?? "", 10);
  let n = Number.isFinite(start) ? start : 1;
  for (let prev = li.previousElementSibling; prev; prev = prev.previousElementSibling) {
    if (prev.tagName === "LI") n++;
  }
  return `${n}. `;
}

/** A Word item's own number ("1.", "a)") when it has one, else "- " for its bullet glyph. */
function wordMarker(p: HTMLElement): string {
  const glyph = (p.querySelector("[style*='mso-list']")?.textContent ?? "").replace(/[\s\u00a0]+/g, "");
  return /^\w{1,4}[.)]$/.test(glyph) ? `${glyph} ` : "- ";
}

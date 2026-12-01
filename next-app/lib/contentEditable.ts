/**
 * Helpers for working with a contenteditable div as a "rich text input".
 *
 * The text representation is the canonical form used for trigger detection
 * and submission. Inside the DOM:
 *
 *   - Plain text nodes count as their textContent
 *   - <br> counts as "\n"
 *   - <img data-shortcode="foo"> counts as ":foo:" (custom emoji)
 *   - <span data-user-id="42">@Alice Andersen</span> counts as its
 *     own textContent ("@Alice Andersen") for trigger detection; the
 *     id is recovered separately by getRaw(), which writes `@[42]`.
 *   - A block (a heading, a list item, or a <div>/<p> a browser made) is
 *     its own line: its edges count as one "\n" wherever the text does not
 *     already break there (OSO-1226).
 *
 * Caret offsets are integer positions in this text representation.
 */

const NL = "\n";

const BLOCK_TAGS = new Set(["DIV", "P", "H2", "UL", "OL", "LI"]);

function isBlock(node: Node): boolean {
  return node.nodeType === Node.ELEMENT_NODE && BLOCK_TAGS.has((node as HTMLElement).tagName);
}

/** One run of the text representation and the node it came from. */
interface Piece {
  node: Node;
  text: string;
  /** A block edge's "\n": no node holds it, and it sits BEFORE `node`. */
  virtual?: boolean;
}

/**
 * THE ONE WALK every helper here reads, so the text, the caret offset and the
 * position an offset resolves to cannot disagree. They used to be three
 * walks, and only the first counted a <div>'s line break: harmless while a
 * browser <div> was the only block, an off-by-one per line once headings and
 * list items are blocks (OSO-1226). `@` at the start of the second item would
 * have read as glued to the first, and opened no suggestions.
 *
 * A block's START breaks at once (its first line is a new line even while
 * empty, which is where the caret in a fresh list item sits); its END breaks
 * only when more text follows, so a body ending in a list has no trailing
 * "\n".
 */
function* pieces(root: Node): Generator<Piece> {
  let last = "";
  let pending = false;
  function* put(node: Node, text: string): Generator<Piece> {
    if (!text) return;
    if (pending && last !== "" && last !== NL) yield { node, text: NL, virtual: true };
    pending = false;
    yield { node, text };
    last = text[text.length - 1]!;
  }
  function* walk(node: Node): Generator<Piece> {
    if (node.nodeType === Node.TEXT_NODE) return yield* put(node, node.textContent ?? "");
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    if (el.tagName === "IMG" && el.dataset.shortcode) return yield* put(el, `:${el.dataset.shortcode}:`);
    if (el.tagName === "BR") return yield* put(el, NL);
    const block = isBlock(el);
    if (block && last !== "" && last !== NL) {
      yield { node: el, text: NL, virtual: true };
      last = NL;
      pending = false;
    }
    for (const child of Array.from(el.childNodes)) yield* walk(child);
    if (block) pending = true;
  }
  for (const child of Array.from(root.childNodes)) yield* walk(child);
}

/** Walk a DOM subtree and produce its text representation. */
export function getTextRepresentation(root: Node): string {
  let text = "";
  for (const piece of pieces(root)) text += piece.text;
  return text;
}

/**
 * Get the caret offset within the text representation: the length of the
 * text before the caret. `cloneContents` keeps the blocks the caret is inside
 * (a partial list item comes back inside its <li>), so the walk above counts
 * their edges exactly as it does for the whole editor.
 */
export function getCaretOffsetInText(root: HTMLElement): number {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return 0;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) return 0;
  const before = document.createRange();
  before.setStart(root, 0);
  before.setEnd(range.endContainer, range.endOffset);
  return getTextRepresentation(before.cloneContents()).length;
}

/** Place the caret at a given text-representation offset within root. */
export function setCaretOffsetInText(root: HTMLElement, target: number): void {
  const result = findDomPositionAtOffset(root, target);
  if (!result) return;
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.setStart(result.node, result.offset);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** The position `shift` places past `node`'s slot in its parent (0 = just before it). */
function slot(node: Node, shift: number): { node: Node; offset: number } {
  const parent = node.parentNode!;
  return { node: parent, offset: Array.prototype.indexOf.call(parent.childNodes, node) + shift };
}

/**
 * Resolve a text-rep offset to a (DOM node, offset) pair.
 *
 * Exported for `lib/richText/editorDom.ts#replaceTextRangeWithFragment`, which
 * is its only caller outside this file — `RichTextInput` reaches it through
 * that helper, not directly.
 */
export function findDomPositionAtOffset(
  root: HTMLElement,
  target: number
): { node: Node; offset: number } | null {
  let consumed = 0;
  for (const { node, text, virtual } of pieces(root)) {
    if (consumed + text.length >= target) {
      // Past a block edge's "\n" is the start of whatever follows it.
      if (virtual) return node.nodeType === Node.TEXT_NODE || isBlock(node) ? { node, offset: 0 } : slot(node, 0);
      if (node.nodeType === Node.TEXT_NODE) return { node, offset: target - consumed };
      // An emoji image or a <br>: the caret goes right after it.
      return slot(node, 1);
    }
    consumed += text.length;
  }
  // Past the end → place at end of root
  return { node: root, offset: root.childNodes.length };
}

/**
 * HEADINGS AND LISTS IN THE EDITOR (OSO-1226): the line-level half of
 * RichTextInput's formatting, as DOM operations. `editorDom.ts` turns these
 * elements into `## ` and `- `/`1. ` lines and back.
 *
 * THE SHAPE THEY KEEP. The editor root holds lines of inline content
 * separated by <br>, and between them whole blocks: <h2>, and <ul>/<ol> of
 * <li>. A block is its own line, so the <br> that would have ended the line
 * it replaces is dropped when a line becomes a block, and put back when a
 * block becomes a line again. Every operation here leaves that shape, which
 * is what lets the serializer and `lib/contentEditable.ts` read it without
 * guessing.
 *
 * NOT `document.execCommand`. It would do most of this in one call, but what
 * it builds differs per browser (a <div> per line in one, styled <span>s in
 * another), and jsdom does not implement it, so none of it could be tested.
 */

const ZWSP = "​";

export type BlockFormat = "h2" | "ul" | "ol";

function isBlockEl(node: Node | null): node is HTMLElement {
  return !!node && node.nodeType === Node.ELEMENT_NODE && /^(H2|UL|OL)$/.test((node as HTMLElement).tagName);
}

function isBr(node: Node | null): boolean {
  return !!node && node.nodeName === "BR";
}

/** Inline content on a root line: not a line break, not a block. */
function isInline(node: Node | null): node is Node {
  return !!node && !isBr(node) && !isBlockEl(node);
}

function elementOf(node: Node): Element | null {
  return node.nodeType === Node.ELEMENT_NODE ? (node as Element) : node.parentElement;
}

/** The heading or list item `node` sits in, inside `root`. */
function blockOf(root: HTMLElement, node: Node): HTMLElement | null {
  const el = elementOf(node)?.closest<HTMLElement>("h2, li") ?? null;
  return el && root.contains(el) ? el : null;
}

/** The toolbar's pressed state: which of the three the caret is in. */
export function activeBlock(root: HTMLElement, range: Range): BlockFormat | null {
  const block = blockOf(root, range.startContainer);
  if (!block) return null;
  if (block.tagName === "H2") return "h2";
  return block.parentElement?.tagName === "OL" ? "ol" : "ul";
}

/** No text a reader would see: empty, or only the caret's zero-width space. */
function isBlank(el: Node): boolean {
  return (el.textContent ?? "").replace(/​/g, "").trim() === "" && !(el as Element).querySelector?.("img");
}

/** A caret placeholder, the same zero-width space `insertBrAtCaret` uses. */
function placeholder(): Text {
  return document.createTextNode(ZWSP);
}

function placeCaret(node: Node, offset: number): void {
  const sel = window.getSelection();
  if (!sel) return;
  const range = document.createRange();
  range.setStart(node, offset);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

/** The caret at the start of `node`'s text (past a placeholder, so typing lands after it). */
function caretInto(node: Node): void {
  const text = node.nodeType === Node.TEXT_NODE ? node : document.createTreeWalker(node, NodeFilter.SHOW_TEXT).nextNode();
  if (text) placeCaret(text, text.textContent === ZWSP ? 1 : 0);
  else placeCaret(node, 0);
}

/**
 * The selection as node + offset pairs, which survive the nodes being MOVED.
 * A live Range does not: the DOM resets a boundary inside a node that is
 * removed, and an append is a remove first. A boundary on an element (the
 * root, between two children) is pinned to a neighbouring text node first.
 */
function saveSelection(range: Range) {
  const pin = (node: Node, offset: number): [Node, number] => {
    if (node.nodeType === Node.TEXT_NODE) return [node, offset];
    const next = node.childNodes[offset];
    if (next?.nodeType === Node.TEXT_NODE) return [next, 0];
    const prev = node.childNodes[offset - 1];
    if (prev?.nodeType === Node.TEXT_NODE) return [prev, prev.textContent!.length];
    return [node, offset];
  };
  const [sc, so] = pin(range.startContainer, range.startOffset);
  const [ec, eo] = pin(range.endContainer, range.endOffset);
  return (root: HTMLElement, fallback: Node) => {
    const sel = window.getSelection();
    if (!sel) return;
    if (!root.contains(sc) || !root.contains(ec) || sc === root || ec === root) return caretInto(fallback);
    const next = document.createRange();
    next.setStart(sc, Math.min(so, sc.nodeType === Node.TEXT_NODE ? sc.textContent!.length : so));
    next.setEnd(ec, Math.min(eo, ec.nodeType === Node.TEXT_NODE ? ec.textContent!.length : eo));
    sel.removeAllRanges();
    sel.addRange(next);
  };
}

/** The ancestor-or-self of `node` that is a direct child of `root`. */
function rootChild(root: HTMLElement, node: Node): Node | null {
  let n: Node | null = node;
  while (n && n.parentNode !== root) n = n.parentNode;
  return n;
}

/**
 * The root-level line at a boundary: its inline nodes, and where it sits
 * (`ref`, the node it ends before) when it is an empty line with none.
 */
function lineAt(root: HTMLElement, container: Node, offset: number): { nodes: Node[]; ref: Node | null } {
  let at: Node | null;
  if (container === root) {
    const next = root.childNodes[offset] ?? null;
    const prev = root.childNodes[offset - 1] ?? null;
    at = isInline(next) ? next : isInline(prev) ? prev : null;
    if (!at) return { nodes: [], ref: next };
  } else {
    at = rootChild(root, container);
    if (!isInline(at)) return { nodes: [], ref: at };
  }
  let first: Node = at;
  while (isInline(first.previousSibling)) first = first.previousSibling!;
  const nodes: Node[] = [];
  for (let n: Node | null = first; isInline(n); n = n.nextSibling) nodes.push(n);
  return { nodes, ref: nodes[nodes.length - 1]!.nextSibling };
}

/**
 * The selection's root lines as one list, an item per line. It stops at the
 * first heading or list in the way, rather than carry lines past it and
 * change their order. Blank lines between the lines are dropped.
 */
function linesToList(root: HTMLElement, range: Range, tag: "UL" | "OL"): HTMLElement {
  const first = lineAt(root, range.startContainer, range.startOffset);
  const last = lineAt(root, range.endContainer, range.endOffset);
  const stop = last.nodes[last.nodes.length - 1] ?? last.ref;
  const list = document.createElement(tag);
  root.insertBefore(list, first.nodes[0] ?? first.ref);
  let li: HTMLElement | null = null;
  let endedOnBr = false;
  for (let n = list.nextSibling; n && !isBlockEl(n); ) {
    const next: ChildNode | null = n.nextSibling;
    endedOnBr = isBr(n);
    if (endedOnBr) {
      n.remove();
      li = null;
    } else {
      if (!li) list.appendChild((li = document.createElement("li")));
      li.appendChild(n);
    }
    if (n === stop) break;
    n = next;
  }
  if (!list.firstChild) list.appendChild(document.createElement("li")).appendChild(placeholder());
  // The list is its own line: the breaks on either side were its edges.
  if (!endedOnBr && isBr(list.nextSibling)) list.nextSibling!.remove();
  if (isBr(list.previousSibling)) list.previousSibling!.remove();
  mergeLists(list);
  return list;
}

/** Wrap one root line's nodes in `wrapper`, which becomes that line. */
function wrapLine(root: HTMLElement, nodes: Node[], ref: Node | null, wrapper: HTMLElement): void {
  root.insertBefore(wrapper, nodes[0] ?? ref);
  if (nodes.length === 0) wrapper.appendChild(placeholder());
  for (const n of nodes) wrapper.appendChild(n);
  // The block is its own line now: the breaks on either side were its edges.
  if (isBr(wrapper.nextSibling)) wrapper.nextSibling!.remove();
  if (isBr(wrapper.previousSibling)) wrapper.previousSibling!.remove();
}

/**
 * Put `nodes` back as a root line where `block` stood, with the <br>s that
 * separate it from inline neighbours (the reverse of `wrapLine`).
 */
function unwrapToLine(block: HTMLElement, nodes: Node[]): Node {
  const line = nodes.length > 0 ? nodes : [placeholder()];
  block.replaceWith(...line);
  const first = line[0]!;
  const last = line[line.length - 1]!;
  if (isInline(first.previousSibling)) first.parentNode!.insertBefore(document.createElement("br"), first);
  if (isInline(last.nextSibling)) last.parentNode!.insertBefore(document.createElement("br"), last.nextSibling);
  return first;
}

/**
 * Take `li` out of its list as a plain line, splitting the list around it.
 * The items after it start a list of their own, numbered from 1 again — what
 * the page will show for a numbered list interrupted by a paragraph.
 */
function liftItem(li: HTMLElement): Node {
  const list = li.parentElement!;
  const rest = document.createElement(list.tagName);
  while (li.nextSibling) rest.appendChild(li.nextSibling);
  list.after(li);
  if (rest.firstChild) li.after(rest);
  if (!list.firstChild) list.remove();
  return unwrapToLine(li, Array.from(li.childNodes));
}

/** Join `list` with a list of its own kind directly before or after it. */
function mergeLists(list: HTMLElement): void {
  const prev = list.previousSibling;
  if (prev instanceof HTMLElement && prev.tagName === list.tagName) {
    while (list.firstChild) prev.appendChild(list.firstChild);
    list.remove();
    list = prev;
  }
  const next = list.nextSibling;
  if (next instanceof HTMLElement && next.tagName === list.tagName) {
    while (next.firstChild) list.appendChild(next.firstChild);
    next.remove();
  }
}

/** A heading turned into an item of a `tag` list, in its place. */
function headingToItem(h2: HTMLElement, tag: "UL" | "OL"): HTMLElement {
  const list = document.createElement(tag);
  const li = list.appendChild(document.createElement("li"));
  li.append(...Array.from(h2.childNodes));
  h2.replaceWith(list);
  mergeLists(list);
  return li;
}

/**
 * The toolbar's heading and list buttons. Pressed again on what it made, it
 * undoes it: a heading goes back to a line, a list item leaves its list. A
 * list button on the other kind of list switches that list over.
 */
export function toggleBlock(root: HTMLElement, range: Range, format: BlockFormat): void {
  const restore = saveSelection(range);
  const block = blockOf(root, range.startContainer);
  const listTag = format === "ol" ? "OL" : "UL";
  let landed: Node;

  if (block?.tagName === "H2") {
    landed = format === "h2" ? unwrapToLine(block, Array.from(block.childNodes)) : headingToItem(block, listTag);
  } else if (block) {
    const list = block.parentElement!;
    if (format === "h2") {
      const line = liftItem(block);
      const h2 = document.createElement("h2");
      const { nodes, ref } = lineAt(root, line, 0);
      wrapLine(root, nodes, ref, h2);
      landed = h2;
    } else if (list.tagName === listTag) {
      // Every selected item of this list leaves it, not only the first.
      const items = Array.from(list.children).filter((li) => range.intersectsNode(li)) as HTMLElement[];
      landed = items.map(liftItem)[0] ?? block;
    } else {
      const other = document.createElement(listTag);
      other.append(...Array.from(list.childNodes));
      list.replaceWith(other);
      mergeLists(other);
      landed = block;
    }
  } else if (format === "h2") {
    const { nodes, ref } = lineAt(root, range.startContainer, range.startOffset);
    const h2 = document.createElement("h2");
    wrapLine(root, nodes, ref, h2);
    landed = h2;
  } else {
    landed = linesToList(root, range, listTag);
  }
  restore(root, landed);
}

/**
 * ENTER IN A HEADING OR A LIST ITEM. True when it handled the key.
 *
 *  - In an item: a new item after it, holding whatever followed the caret.
 *    In an EMPTY item: the list ends there, and the item becomes a line —
 *    how every word processor leaves a list.
 *  - In a heading: what followed the caret goes to a new line under it. At
 *    the heading's start, an empty line opens above it instead, so the
 *    heading does not leave its text behind.
 */
export function splitBlockAtCaret(root: HTMLElement, range: Range): boolean {
  const block = blockOf(root, range.startContainer);
  if (!block) return false;
  range.deleteContents();
  if (block.tagName === "LI" && isBlank(block)) {
    caretInto(liftItem(block));
    return true;
  }
  const tail = document.createRange();
  tail.setStart(range.startContainer, range.startOffset);
  tail.setEnd(block, block.childNodes.length);
  const moved = tail.extractContents();

  if (block.tagName === "LI") {
    const li = document.createElement("li");
    li.appendChild(isBlank(moved) ? placeholder() : moved);
    if (isBlank(block)) block.replaceChildren(placeholder());
    block.after(li);
    caretInto(li);
    return true;
  }
  if (isBlank(block)) {
    // At the heading's start: the text stays a heading, a line opens above.
    block.replaceChildren(...Array.from(moved.childNodes));
    const line = placeholder();
    block.before(line);
    if (isInline(line.previousSibling)) line.before(document.createElement("br"));
    caretInto(block);
    return true;
  }
  const line = isBlank(moved) ? [placeholder()] : Array.from(moved.childNodes);
  block.after(...line);
  const last = line[line.length - 1]!;
  if (isInline(last.nextSibling)) last.after(document.createElement("br"));
  caretInto(line[0]!);
  return true;
}

/**
 * BACKSPACE AT THE START OF A HEADING OR A LIST ITEM takes the formatting
 * off, and the text stays where it is: the next Backspace joins it to the
 * line above as usual. Left to the browser, the first Backspace merged the
 * item into whatever came before, each browser its own way. True when it
 * handled the key.
 */
export function liftBlockAtStart(root: HTMLElement, range: Range): boolean {
  if (!range.collapsed) return false;
  const block = blockOf(root, range.startContainer);
  if (!block) return false;
  const before = document.createRange();
  before.setStart(block, 0);
  before.setEnd(range.startContainer, range.startOffset);
  if (!isBlank(before.cloneContents())) return false;
  const restore = saveSelection(range);
  const landed = block.tagName === "LI" ? liftItem(block) : unwrapToLine(block, Array.from(block.childNodes));
  restore(root, landed);
  return true;
}

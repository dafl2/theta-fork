// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { scrollCaretIntoView } from "../caretInView";

/**
 * jsdom lays nothing out — every rect is zero and nothing scrolls — so what is
 * stubbed here is the geometry, and what is asserted is the decision: how far
 * to scroll, in which scrollport, and when to leave well alone.
 */

/**
 * The geometry the caret is pretending to have. `vitest.setup.ts` gives
 * `Range` a zeroed `getBoundingClientRect` because jsdom has none; this file
 * assigns over it so each case can place the caret somewhere real.
 */
let caretRect: Partial<DOMRect> = {};

/** Put the caret at the end of `node`'s text and pin its client rect. */
function caretAt(node: Node, bottom: number) {
  const selection = window.getSelection()!;
  const range = document.createRange();
  range.selectNodeContents(node);
  range.collapse(false);
  selection.removeAllRanges();
  selection.addRange(range);
  caretRect = { bottom, top: bottom - 20, height: 20, width: 0 };
}

function editorInBody(text = "en kommentar") {
  const editor = document.createElement("div");
  editor.textContent = text;
  document.body.appendChild(editor);
  return editor;
}

describe("scrollCaretIntoView", () => {
  const scrollBy = vi.fn();

  beforeEach(() => {
    document.body.innerHTML = "";
    scrollBy.mockClear();
    caretRect = {};
    vi.stubGlobal("scrollBy", scrollBy);
    Object.defineProperty(window, "innerHeight", { value: 800, configurable: true });
    Range.prototype.getBoundingClientRect = () => caretRect as DOMRect;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("scrolls the page when the caret sits below the fold", () => {
    const editor = editorInBody();
    caretAt(editor.firstChild!, 900);

    scrollCaretIntoView(editor);

    // 900 + 32 of margin - 800 of viewport.
    expect(scrollBy).toHaveBeenCalledWith(0, 132);
  });

  /**
   * THE CASE THE BROWSER GETS WRONG. Chrome already scrolls a caret that has
   * gone under the fold — flush to the edge, where the send button and the
   * phone keyboard are. A caret that is technically visible still needs room.
   */
  it("scrolls when the caret is on screen but flush against the bottom", () => {
    const editor = editorInBody();
    caretAt(editor.firstChild!, 790);

    scrollCaretIntoView(editor);

    expect(scrollBy).toHaveBeenCalledWith(0, 22);
  });

  it("leaves a caret with room above the fold alone", () => {
    const editor = editorInBody();
    caretAt(editor.firstChild!, 400);

    scrollCaretIntoView(editor);

    expect(scrollBy).not.toHaveBeenCalled();
  });

  /** Growth pushes down; scrolling up is the browser's job — see the header. */
  it("never scrolls back up for a caret above the top", () => {
    const editor = editorInBody();
    caretAt(editor.firstChild!, -50);

    scrollCaretIntoView(editor);

    expect(scrollBy).not.toHaveBeenCalled();
  });

  it("measures against the visual viewport, so a keyboard counts", () => {
    vi.stubGlobal("visualViewport", { height: 400, offsetTop: 0 });
    const editor = editorInBody();
    caretAt(editor.firstChild!, 500);

    scrollCaretIntoView(editor);

    // The window is still 800 tall; the keyboard has taken half of it.
    expect(scrollBy).toHaveBeenCalledWith(0, 132);
  });

  /** A composer inside a scrollport, e.g. the post composer's dialog body. */
  function dialogBody({ scrolls }: { scrolls: boolean }) {
    const container = document.createElement("div");
    container.style.overflowY = "auto";
    Object.defineProperty(container, "scrollHeight", { value: scrolls ? 1200 : 300 });
    Object.defineProperty(container, "clientHeight", { value: 300 });
    vi.spyOn(container, "getBoundingClientRect").mockReturnValue({
      bottom: 600,
      top: 300,
    } as DOMRect);
    document.body.appendChild(container);
    const editor = document.createElement("div");
    editor.textContent = "et opslag";
    container.appendChild(editor);
    return { container, editor };
  }

  describe("inside a scrollport of its own", () => {
    it("scrolls the container rather than the page", () => {
      const { container, editor } = dialogBody({ scrolls: true });
      caretAt(editor.firstChild!, 620);

      scrollCaretIntoView(editor);

      // 620 + 32 - 600, and the page itself does not move.
      expect(container.scrollTop).toBe(52);
      expect(scrollBy).not.toHaveBeenCalled();
    });

    /**
     * The post composer's dialog body is `overflow-y-auto` whether or not it
     * has overflowed. An `overflow` declaration is not a scrollport until
     * there is something to scroll — otherwise a short composer would answer
     * for a caret the page, not it, has to reveal.
     */
    it("falls through to the page when the container has nothing to scroll", () => {
      const { container, editor } = dialogBody({ scrolls: false });
      caretAt(editor.firstChild!, 900);

      scrollCaretIntoView(editor);

      expect(container.scrollTop).toBe(0);
      expect(scrollBy).toHaveBeenCalledWith(0, 132);
    });
  });

  /**
   * OSO-661 — A COMPOSER MOVES ITS OWN SCROLLPORT OR NOTHING.
   *
   * The chat dock is `position: fixed` over the feed and nothing between it
   * and its composer scrolls, so the walk used to come up empty and the page
   * was the fallback. The dock does not move with the document, so that
   * scrolled the FEED a few pixels per character and brought the caret no
   * closer to anywhere.
   */
  describe("inside a fixed overlay", () => {
    function overlay() {
      const el = document.createElement("div");
      el.style.position = "fixed";
      document.body.appendChild(el);
      return el;
    }

    it("scrolls nothing rather than the page behind it", () => {
      const dock = overlay();
      const editor = document.createElement("div");
      editor.textContent = "en besked";
      dock.appendChild(editor);
      caretAt(editor.firstChild!, 900);

      scrollCaretIntoView(editor);

      expect(scrollBy).not.toHaveBeenCalled();
    });

    /** A scrollport of the overlay's own is still found — it comes first. */
    it("still scrolls the dialog body an overlay does have", () => {
      const { container, editor } = dialogBody({ scrolls: true });
      overlay().appendChild(container);
      caretAt(editor.firstChild!, 620);

      scrollCaretIntoView(editor);

      expect(container.scrollTop).toBe(52);
      expect(scrollBy).not.toHaveBeenCalled();
    });

    /**
     * `fixed inset-0 … overflow-y-auto` on ONE node is the standard modal
     * (ImageCropper). Giving up in front of a scrollport because the same node
     * is also fixed would kill caret scrolling with the answer in reach.
     */
    it("scrolls an overlay that is itself the scrollport", () => {
      const { container, editor } = dialogBody({ scrolls: true });
      container.style.position = "fixed";
      caretAt(editor.firstChild!, 620);

      scrollCaretIntoView(editor);

      expect(container.scrollTop).toBe(52);
      expect(scrollBy).not.toHaveBeenCalled();
    });
  });

  /**
   * STICKY IS NOT FIXED. It travels with its scroll container, so an ancestor
   * scrollport — here the page — scrolls it like anything else. The app is
   * full of `sticky top-[4.5rem]` wrappers; a composer under one still wants
   * the OSO-604 margin.
   */
  it("still scrolls the page for a composer under a sticky wrapper", () => {
    const wrapper = document.createElement("div");
    wrapper.style.position = "sticky";
    document.body.appendChild(wrapper);
    const editor = document.createElement("div");
    editor.textContent = "en kommentar";
    wrapper.appendChild(editor);
    caretAt(editor.firstChild!, 900);

    scrollCaretIntoView(editor);

    expect(scrollBy).toHaveBeenCalledWith(0, 132);
  });

  it("does nothing when the caret is not in this editor", () => {
    const other = editorInBody("et andet felt");
    const editor = editorInBody();
    caretAt(other.firstChild!, 900);

    scrollCaretIntoView(editor);

    expect(scrollBy).not.toHaveBeenCalled();
  });

  /**
   * A collapsed range has no box in a handful of positions. The bottom of the
   * editor is the right answer there: a caret with no box is one on the last,
   * empty line.
   */
  it("falls back to the bottom of the editor when the caret has no box", () => {
    const editor = editorInBody();
    caretAt(editor.firstChild!, 0);
    caretRect = { bottom: 0, height: 0 };
    vi.spyOn(editor, "getBoundingClientRect").mockReturnValue({ bottom: 850 } as DOMRect);

    scrollCaretIntoView(editor);

    expect(scrollBy).toHaveBeenCalledWith(0, 82);
  });
});

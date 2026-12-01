import { describe, expect, it } from "vitest";
import { computeAnchoredPosition, type Rect } from "@/lib/anchoredPosition";

const GAP = 4;
const MARGIN = 8;

/** A full-height phone viewport, keyboard closed. */
const PHONE: Rect = { top: 0, bottom: 800, left: 0, width: 390 };
/** The same phone with the software keyboard up: the visual viewport shrinks. */
const PHONE_KEYBOARD: Rect = { top: 0, bottom: 380, left: 0, width: 390 };

function anchor(top: number, height = 44, left = 16, width = 358): Rect {
  return { top, bottom: top + height, left, width };
}

describe("computeAnchoredPosition", () => {
  it("sits just above the anchor when there is room", () => {
    const pos = computeAnchoredPosition({
      anchor: anchor(600),
      viewport: PHONE,
      desiredHeight: 200,
    });

    expect(pos.placement).toBe("above");
    expect(pos.maxHeight).toBe(200);
    expect(pos.top).toBe(600 - GAP - 200);
  });

  // OSO-380: the composer near the top of a keyboard-shrunk viewport left no
  // room above, and the panel was rendered off the top edge anyway.
  it("flips below when the anchor is too close to the top", () => {
    const pos = computeAnchoredPosition({
      anchor: anchor(20),
      viewport: PHONE,
      desiredHeight: 200,
    });

    expect(pos.placement).toBe("below");
    expect(pos.top).toBe(20 + 44 + GAP);
    expect(pos.top).toBeGreaterThanOrEqual(PHONE.top + MARGIN);
  });

  it("stays inside the viewport whichever side it lands on", () => {
    const viewports = [PHONE, PHONE_KEYBOARD];
    const tops = [0, 12, 40, 150, 300, 370, 500, 780];

    for (const viewport of viewports) {
      for (const top of tops) {
        const pos = computeAnchoredPosition({
          anchor: anchor(top),
          viewport,
          desiredHeight: 260,
        });

        expect(pos.top).toBeGreaterThanOrEqual(viewport.top + MARGIN);
        expect(pos.top + pos.maxHeight).toBeLessThanOrEqual(viewport.bottom - MARGIN);
        expect(pos.left).toBeGreaterThanOrEqual(viewport.left + MARGIN);
        expect(pos.left + pos.width).toBeLessThanOrEqual(viewport.left + viewport.width - MARGIN);
      }
    }
  });

  it("caps its height to the space actually available rather than overflowing", () => {
    // 188px above, 124px below — neither holds a 300px list.
    const pos = computeAnchoredPosition({
      anchor: anchor(200),
      viewport: PHONE_KEYBOARD,
      desiredHeight: 300,
    });

    expect(pos.maxHeight).toBeLessThan(300);
    expect(pos.top + pos.maxHeight).toBeLessThanOrEqual(PHONE_KEYBOARD.bottom - MARGIN);
  });

  /**
   * OSO-516. `desiredHeight` is a guess the caller makes before the panel has
   * rendered; the profile card's is 260 and its fullest profiles are 330–390.
   * Below, the cap is the room the viewport has, so a tall card on a tall
   * screen renders at its natural height instead of scrolling inside the
   * guess. Above, the box hangs from `top` and the guess IS the cap — see
   * `AnchoredPosition.maxHeight`.
   */
  it("does not cap a panel below at its estimate when the viewport has room", () => {
    const pos = computeAnchoredPosition({
      anchor: anchor(100),
      viewport: PHONE,
      preferred: "below",
      desiredHeight: 260,
    });

    expect(pos.placement).toBe("below");
    expect(pos.maxHeight).toBeGreaterThanOrEqual(390);
    // ...and still exactly the room there is, no more.
    expect(pos.top + pos.maxHeight).toBe(PHONE.bottom - MARGIN);
  });

  it("caps a panel above at the height its top was computed from", () => {
    const pos = computeAnchoredPosition({
      anchor: anchor(600),
      viewport: PHONE,
      desiredHeight: 260,
    });

    expect(pos.placement).toBe("above");
    expect(pos.maxHeight).toBe(260);
    expect(pos.top + pos.maxHeight).toBe(600 - GAP);
  });

  it("does not flip into a side that is no roomier than the preferred one", () => {
    // Dead centre: both sides are equally cramped, so it keeps its preference
    // instead of jumping sides as the list grows.
    const pos = computeAnchoredPosition({
      anchor: anchor(180, 44),
      viewport: PHONE_KEYBOARD,
      desiredHeight: 400,
    });

    expect(pos.placement).toBe("above");
  });

  it("honours a preference for below", () => {
    const pos = computeAnchoredPosition({
      anchor: anchor(100),
      viewport: PHONE,
      preferred: "below",
      desiredHeight: 200,
    });

    expect(pos.placement).toBe("below");
  });

  it("matches the anchor's width, capped by maxWidth", () => {
    const wide = computeAnchoredPosition({
      anchor: anchor(600, 44, 16, 358),
      viewport: PHONE,
      desiredHeight: 100,
      maxWidth: 320,
    });
    expect(wide.width).toBe(320);

    const narrow = computeAnchoredPosition({
      anchor: anchor(600, 44, 16, 200),
      viewport: PHONE,
      desiredHeight: 100,
      maxWidth: 320,
    });
    expect(narrow.width).toBe(200);
  });

  it("pulls a panel back in when the anchor hangs off the right edge", () => {
    const pos = computeAnchoredPosition({
      anchor: anchor(600, 44, 300, 200),
      viewport: PHONE,
      desiredHeight: 100,
    });

    expect(pos.left + pos.width).toBeLessThanOrEqual(PHONE.width - MARGIN);
  });

  it("offsets against a visual viewport that starts below the layout one", () => {
    // iOS scrolls the visual viewport down inside the layout viewport when the
    // keyboard opens; `top` is then non-zero and everything shifts with it.
    const shifted: Rect = { top: 120, bottom: 500, left: 0, width: 390 };
    const pos = computeAnchoredPosition({
      anchor: anchor(130),
      viewport: shifted,
      desiredHeight: 200,
    });

    expect(pos.top).toBeGreaterThanOrEqual(shifted.top + MARGIN);
    expect(pos.top + pos.maxHeight).toBeLessThanOrEqual(shifted.bottom - MARGIN);
  });

  /**
   * OSO-507. The caret autocompletes match the width of what they complete, so
   * anchor width is the right default. A profile hover card is a fixed-width
   * card hanging off a name that may be a few characters long, and taking the
   * anchor's width would size it wrong AND clamp its left edge against a width
   * it does not have — so it would still overrun the right edge.
   */
  describe("width override", () => {
    it("uses the panel's own width instead of the anchor's", () => {
      const pos = computeAnchoredPosition({
        anchor: anchor(600, 44, 16, 40),
        viewport: PHONE,
        desiredHeight: 200,
        width: 300,
      });

      expect(pos.width).toBe(300);
    });

    it("clamps the left edge against the overridden width", () => {
      // A narrow anchor hard against the right edge: with the anchor's own
      // 40px the panel would be placed at 350 and run 300px off screen.
      const pos = computeAnchoredPosition({
        anchor: anchor(600, 44, 350, 40),
        viewport: PHONE,
        desiredHeight: 200,
        width: 300,
      });

      expect(pos.left + pos.width).toBeLessThanOrEqual(PHONE.width - MARGIN);
    });

    it("still yields to a viewport narrower than the panel", () => {
      const pos = computeAnchoredPosition({
        anchor: anchor(600, 44, 16, 40),
        viewport: { top: 0, bottom: 800, left: 0, width: 200 },
        desiredHeight: 200,
        width: 300,
      });

      expect(pos.width).toBe(200 - MARGIN * 2);
    });

    /**
     * OSO-572. `left` alone cannot hold a box that is wider than the space
     * there is: pin the left edge at the margin and the surplus hangs off the
     * right instead. The narrowing is what makes the clamp mean anything, so
     * both edges are asserted together — and a caller that ignores `width` and
     * draws at a cap of its own puts the bug straight back.
     */
    it("keeps BOTH edges of an over-wide centred panel inside the viewport", () => {
      const narrow = { top: 0, bottom: 800, left: 0, width: 240 };
      for (const left of [0, 20, 100, 200]) {
        const pos = computeAnchoredPosition({
          anchor: anchor(600, 44, left, 40),
          viewport: narrow,
          desiredHeight: 40,
          minHeight: 40,
          width: 400,
          maxWidth: 280,
          align: "center",
        });

        expect(pos.left).toBeGreaterThanOrEqual(MARGIN);
        expect(pos.left + pos.width).toBeLessThanOrEqual(narrow.width - MARGIN);
      }
    });

    it("leaves anchor-derived width alone when not given", () => {
      const pos = computeAnchoredPosition({
        anchor: anchor(600, 44, 16, 358),
        viewport: PHONE,
        desiredHeight: 200,
      });

      expect(pos.width).toBe(358);
    });
  });

  /**
   * OSO-554. A hover tooltip is centred on the chip it belongs to, and the
   * chip can sit anywhere — including hard against the right edge of a docked
   * chat window. `-translate-x-1/2` centres but cannot clamp, which is half of
   * why that tooltip was being cut off.
   */
  describe("centred alignment", () => {
    it("centres the panel on the anchor rather than lining up their left edges", () => {
      const pos = computeAnchoredPosition({
        anchor: anchor(600, 44, 100, 40),
        viewport: PHONE,
        desiredHeight: 40,
        minHeight: 40,
        width: 200,
        align: "center",
      });

      expect(pos.left).toBe(100 + 20 - 100);
    });

    it("still keeps a centred panel inside the viewport", () => {
      for (const left of [0, 4, 180, 340, 386]) {
        const pos = computeAnchoredPosition({
          anchor: anchor(600, 44, left, 40),
          viewport: PHONE,
          desiredHeight: 40,
          minHeight: 40,
          width: 280,
          align: "center",
        });

        expect(pos.left).toBeGreaterThanOrEqual(PHONE.left + MARGIN);
        expect(pos.left + pos.width).toBeLessThanOrEqual(PHONE.left + PHONE.width - MARGIN);
      }
    });
  });

  /**
   * The 96px floor is a list panel's — less than one row plus padding is not
   * worth rendering. A tooltip is legitimately shorter than that, and the floor
   * reserved a box three times its size, which hung it that far off the anchor.
   */
  describe("height floor override", () => {
    it("hangs a short panel right against the anchor", () => {
      const pos = computeAnchoredPosition({
        anchor: anchor(600),
        viewport: PHONE,
        desiredHeight: 40,
        minHeight: 40,
      });

      expect(pos.maxHeight).toBe(40);
      expect(pos.top).toBe(600 - GAP - 40);
    });

    it("keeps the 96px floor for callers that do not know their height", () => {
      const pos = computeAnchoredPosition({
        anchor: anchor(600),
        viewport: PHONE,
        desiredHeight: 40,
      });

      expect(pos.maxHeight).toBe(96);
    });
  });
});

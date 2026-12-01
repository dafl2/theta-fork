import { describe, it, expect, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useAnchoredPosition } from "../useAnchoredPosition";

/**
 * WHAT THIS HOOK PUBLISHES, AND HOW OFTEN — OSO-761.
 *
 * `computeAnchoredPosition` is pure and hands back a fresh object every call,
 * so a `setPos` that stores it unconditionally re-renders the consumer on every
 * event this hook listens to. That listener list includes `scroll` CAPTURED ON
 * WINDOW, which is deliberate — it is how the hook hears an anchor scrolling
 * inside some ancestor — but it also means the hook hears a panel scrolling
 * inside ITSELF. The group notification popover became the first consumer with
 * an `overflow-y: auto` body, and flicking through its settings on a short
 * viewport re-rendered the whole settings subtree at scroll rate while the
 * anchor had not moved a pixel.
 *
 * jsdom lays nothing out, so the anchor's rect is stubbed and the render count
 * is the measurement.
 */

const originalRect = Element.prototype.getBoundingClientRect;
let rect = { top: 100, bottom: 138, left: 40, right: 82, width: 42, height: 38 };

function stubRect() {
  Element.prototype.getBoundingClientRect = function (this: Element) {
    return rect as DOMRect;
  };
}

afterEach(() => {
  Element.prototype.getBoundingClientRect = originalRect;
  rect = { top: 100, bottom: 138, left: 40, right: 82, width: 42, height: 38 };
});

/** A mounted anchor plus a counter for how often the consumer re-rendered. */
function mountAnchored() {
  stubRect();
  const el = window.document.createElement("div");
  window.document.body.appendChild(el);
  const ref = { current: el };
  const counter = { renders: 0 };

  const view = renderHook(() => {
    counter.renders += 1;
    return useAnchoredPosition(ref, true, {
      preferred: "below",
      desiredHeight: 200,
      width: 320,
    });
  });

  return { ...view, counter, el };
}

/** A scroll from INSIDE the panel: it does not bubble, it is captured. */
function scrollFrom(el: Element) {
  act(() => {
    el.dispatchEvent(new Event("scroll", { bubbles: false }));
  });
}

describe("useAnchoredPosition — an unchanged measurement is not news", () => {
  /**
   * ONE RENDER, NOT ONE PER EVENT — and one is the floor React allows, not a
   * leak: a state update dispatched from outside render "may still need to
   * render that specific component before bailing out", after which the eager
   * comparison skips every identical update that follows. Unguarded this is
   * ten renders for ten events; guarded it is at most one however many arrive.
   */
  it("stops re-rendering however long the scroll goes on", () => {
    const { counter, el } = mountAnchored();
    const settled = counter.renders;

    for (let i = 0; i < 10; i += 1) scrollFrom(el);

    expect(counter.renders - settled).toBeLessThanOrEqual(1);
  });

  it("still re-renders when the anchor actually moves", () => {
    // The guard must not be a freeze: the whole point of listening to scroll
    // is the case where the anchor HAS moved.
    const { counter, el, result } = mountAnchored();
    const settled = counter.renders;
    const before = result.current?.top;

    rect = { ...rect, top: 300, bottom: 338 };
    scrollFrom(el);

    expect(counter.renders).toBeGreaterThan(settled);
    expect(result.current?.top).not.toBe(before);
  });

  it("keeps the same object across an unchanged re-measure", () => {
    // The identity is the mechanism: a fresh object with equal fields is what
    // made every consumer re-render, so holding the previous one IS the fix.
    const { result, el } = mountAnchored();
    const first = result.current;

    scrollFrom(el);
    scrollFrom(el);

    expect(result.current).toBe(first);
  });
});

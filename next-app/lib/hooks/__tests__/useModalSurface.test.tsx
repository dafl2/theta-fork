import { describe, it, expect, afterEach } from "vitest";
import { focusablesIn } from "../useModalSurface";

/**
 * THE FILTER THAT STOPS A TRAP FROM BECOMING A CAGE (OSO-639 review).
 *
 * `focusablesIn` feeds both halves of the contract: which element focus moves
 * to when a surface opens, and which two are the ends of the Tab ring. A match
 * that is `display: none` cannot take focus — `.focus()` on one is a no-op by
 * spec — so including it means focus-in silently fails and the trap then
 * bounces every Tab off an element that can never hold it.
 *
 * `ImageLightbox` is where this bites, because it is the first surface with
 * responsive duplicates: a `lg:hidden` close button before everything else in
 * DOM order, and a `hidden lg:block` thumbnail strip after it. On a desktop
 * viewport the first is invisible; on a phone the last is.
 *
 * WHY THIS IS TESTED ON THE HELPER AND NOT THROUGH A RENDER. jsdom loads no
 * Tailwind, so `lg:hidden` styles nothing and every element is "visible" there
 * — a component test would go green against the broken version. jsdom also
 * ships no `checkVisibility` at all, so these cases install one, which is
 * exactly the shape a real browser provides.
 */

const withCheckVisibility = (el: HTMLElement, visible: boolean) => {
  Object.defineProperty(el, "checkVisibility", {
    configurable: true,
    value: () => visible,
  });
};

afterEach(() => {
  document.body.innerHTML = "";
});

function panelWith(html: string): HTMLElement {
  const panel = document.createElement("div");
  panel.innerHTML = html;
  document.body.appendChild(panel);
  return panel;
}

describe("focusablesIn", () => {
  it("keeps every match when the browser cannot answer the question", () => {
    // jsdom, and anything older than Chrome 105 / Firefox 106 / Safari 17.4.
    const panel = panelWith("<button>en</button><button>to</button>");

    expect(focusablesIn(panel).map((el) => el.textContent)).toEqual(["en", "to"]);
  });

  it("drops a match the browser reports as not rendered", () => {
    const panel = panelWith(
      '<button id="skjult">mobil-luk</button><button id="synlig">forrige</button>',
    );
    withCheckVisibility(panel.querySelector<HTMLElement>("#skjult")!, false);
    withCheckVisibility(panel.querySelector<HTMLElement>("#synlig")!, true);

    expect(focusablesIn(panel).map((el) => el.id)).toEqual(["synlig"]);
  });

  /**
   * The exact shape of the bug: the hidden one is FIRST, so it is what
   * focus-in would have reached for and what the forward Tab clamp would have
   * bounced off.
   */
  it("does not offer a hidden first match as the way in", () => {
    const panel = panelWith(
      '<button id="mobil">luk</button><button id="desktop">luk</button><button id="sidste">miniature</button>',
    );
    withCheckVisibility(panel.querySelector<HTMLElement>("#mobil")!, false);
    withCheckVisibility(panel.querySelector<HTMLElement>("#desktop")!, true);
    withCheckVisibility(panel.querySelector<HTMLElement>("#sidste")!, false);

    const stops = focusablesIn(panel);

    expect(stops[0].id).toBe("desktop");
    expect(stops[stops.length - 1].id).toBe("desktop");
  });

  it("still skips disabled controls and tabindex -1", () => {
    const panel = panelWith(
      '<button disabled>nej</button><div tabindex="-1">nej</div><a href="#x">ja</a>',
    );

    expect(focusablesIn(panel).map((el) => el.tagName)).toEqual(["A"]);
  });
});

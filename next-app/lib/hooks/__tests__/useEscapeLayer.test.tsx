import { describe, it, expect } from "vitest";
import { render } from "@testing-library/react";
import { useRef } from "react";
import { ESCAPE_LAYER, useEscapeLayer } from "../useEscapeLayer";

/**
 * WHICH OPEN SURFACE ANSWERS ESCAPE
 *
 * The first attempt at OSO-434 had each document-level listener bail on
 * `e.defaultPrevented` and mark the key handled when it acted. That expresses
 * "innermost wins" only where the surfaces are NESTED and the inner one is
 * capture-phase — true of `useDismissable` and of nothing else. Between peers
 * it degrades to document registration order, i.e. mount order, and mount order
 * is not a fact about what is in front:
 *
 *   - the chat dock registers when its first window opens and stays registered
 *     while minimized, so it consumed the Escape meant for a composer opened
 *     afterwards;
 *   - a lightbox opened from a message inside a docked conversation registers
 *     AFTER the dock, so the dock answered for the fullscreen thing in front;
 *   - and the dock re-registers whenever a second window opens or closes, so
 *     the answer was not even stable within one session.
 *
 * These are the rules that replaced it. They are asserted on the registry
 * rather than through three components, because what is being pinned is the
 * ORDER — and a test that drives it through the components would be pinning
 * mount order all over again.
 */

/** Renders one layer and reports whether it currently answers. */
function Layer({
  rank,
  withPanel = false,
  children,
  report,
}: {
  rank: number;
  withPanel?: boolean;
  children?: React.ReactNode;
  report: (isTopmost: (scope?: "all" | "rank") => boolean) => void;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const isTopmost = useEscapeLayer(true, rank, withPanel ? panel : undefined);
  report(isTopmost);
  return <div ref={panel}>{children}</div>;
}

/** Collects the layers' predicates by name, read AFTER everything has mounted. */
function harness() {
  const probes: Record<string, (scope?: "all" | "rank") => boolean> = {};
  return {
    probes,
    of: (name: string) => (fn: (scope?: "all" | "rank") => boolean) => {
      probes[name] = fn;
    },
  };
}

describe("useEscapeLayer", () => {
  it("gives the key to what is painted in front, whatever mounted first", () => {
    const h = harness();
    // The dock mounts FIRST and stays mounted — which is exactly the shape
    // that made it swallow the composer's Escape.
    render(
      <>
        <Layer rank={ESCAPE_LAYER.dock} report={h.of("dock")} />
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("dialog")} />
      </>,
    );

    expect(h.probes.dialog()).toBe(true);
    expect(h.probes.dock()).toBe(false);
  });

  it("gives it to the lightbox over a chat window, whichever opened first", () => {
    const h = harness();
    render(
      <>
        <Layer rank={ESCAPE_LAYER.dock} report={h.of("dock")} />
        <Layer rank={ESCAPE_LAYER.lightbox} withPanel report={h.of("lightbox")} />
      </>,
    );

    expect(h.probes.lightbox()).toBe(true);
    expect(h.probes.dock()).toBe(false);
  });

  /**
   * React flushes passive effects CHILD-FIRST, so a nested layer registers
   * BEFORE its parent and registration order names the wrong one. Containment
   * is what corrects it — the rule `ui/Dialog` already had for stacked dialogs.
   */
  it("puts a layer that contains another underneath it, at equal rank", () => {
    const h = harness();
    render(
      <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("outer")}>
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("inner")} />
      </Layer>,
    );

    expect(h.probes.inner()).toBe(true);
    expect(h.probes.outer()).toBe(false);
  });

  // …and across ranks, so a confirmation opened inside the lightbox's sidebar
  // wins over the lightbox around it even though the lightbox is drawn higher.
  it("puts a container underneath even when it out-ranks what it holds", () => {
    const h = harness();
    render(
      <Layer rank={ESCAPE_LAYER.lightbox} withPanel report={h.of("lightbox")}>
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("dialog")} />
      </Layer>,
    );

    expect(h.probes.dialog()).toBe(true);
    expect(h.probes.lightbox()).toBe(false);
  });

  it("gives it to the later of two siblings of equal rank", () => {
    const h = harness();
    render(
      <>
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("first")} />
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("second")} />
      </>,
    );

    expect(h.probes.second()).toBe(true);
    expect(h.probes.first()).toBe(false);
  });

  /**
   * "IS ANYTHING OVER ME" AND "IS ONE OF MY OWN KIND OVER ME" ARE DIFFERENT
   * QUESTIONS, and `"rank"` is where they part. `ui/Dialog`'s focus trap must
   * keep holding Tab while a NON-modal surface is drawn over it — only another
   * dialog stands the trap down — and `ImageLightbox`'s arrow keys ask the
   * same shape of question, because only another lightbox wants them.
   */
  it("ignores a higher layer when asked only about its own kind", () => {
    const h = harness();
    render(
      <>
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("dialog")} />
        <Layer rank={ESCAPE_LAYER.lightbox} withPanel report={h.of("lightbox")} />
      </>,
    );

    // Escape belongs to the lightbox…
    expect(h.probes.dialog()).toBe(false);
    expect(h.probes.lightbox()).toBe(true);
    // …and the dialog still owns Tab, because no other DIALOG is over it.
    expect(h.probes.dialog("rank")).toBe(true);
  });

  /**
   * The peer case containment cannot see: two `ImageLightbox`es, the inner one
   * opened from an image on a comment in the outer one's sidebar. Both portal
   * to `document.body`, so neither panel holds the other — registration order
   * is all there is, and it is enough.
   */
  it("gives its own kind to the later of two peers that do not contain one another", () => {
    const h = harness();
    render(
      <>
        <Layer rank={ESCAPE_LAYER.lightbox} withPanel report={h.of("outer")} />
        <Layer rank={ESCAPE_LAYER.lightbox} withPanel report={h.of("inner")} />
      </>,
    );

    expect(h.probes.outer("rank")).toBe(false);
    expect(h.probes.inner("rank")).toBe(true);
  });

  it("still stands a trap down for a dialog stacked on it", () => {
    const h = harness();
    render(
      <>
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("composer")} />
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("confirm")} />
      </>,
    );

    expect(h.probes.composer("rank")).toBe(false);
    expect(h.probes.confirm("rank")).toBe(true);
  });

  it("hands the key back when the layer in front unmounts", () => {
    const h = harness();
    const { rerender } = render(
      <>
        <Layer rank={ESCAPE_LAYER.dock} report={h.of("dock")} />
        <Layer rank={ESCAPE_LAYER.dialog} withPanel report={h.of("dialog")} />
      </>,
    );
    expect(h.probes.dock()).toBe(false);

    rerender(
      <>
        <Layer rank={ESCAPE_LAYER.dock} report={h.of("dock")} />
      </>,
    );
    expect(h.probes.dock()).toBe(true);
  });

  it("answers for a lone layer, and for none at all", () => {
    const h = harness();
    const { unmount } = render(
      <Layer rank={ESCAPE_LAYER.dock} report={h.of("dock")} />,
    );
    expect(h.probes.dock()).toBe(true);

    unmount();
    expect(h.probes.dock()).toBe(false);
  });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, act } from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { LogoIdent } from "../LogoIdent";

/**
 * The ident replaced an `<h1>Theta</h1>` on the signed-out screens, so two
 * things that used to be free now rest on this component and are pinned here.
 *
 * ONE: it still carries the name. Nothing else on those pages says "Theta"
 * any more — the wordmark is drawn, not typed.
 *
 * TWO: an environment that does not animate shows the FINISHED mark, not a
 * bare contour. That is the failure worth a test: the mark renders from a
 * clip rect that starts BELOW the glyph and rises through it, so a component
 * that stops at frame zero renders an outline with nothing inside it, and it
 * does so silently. `prefers-reduced-motion` and a browser with no
 * `matchMedia` both land on that path.
 *
 * THREE, and it is the opposite of TWO on purpose: the SERVER render is the
 * ident's FIRST frame, so the pre-hydration paint is where the animation
 * starts from and nothing ever moves backwards. Seeding the finished mark
 * instead put a whole logo in the HTML and then blanked it on the first
 * animation frame — a pop whose length was the network's.
 */

const inkClipY = (c: HTMLElement) =>
  Number(c.querySelector("clipPath rect")!.getAttribute("y"));
const contourOpacity = (c: HTMLElement) =>
  Number(c.querySelector("g[transform] > g")!.getAttribute("opacity"));

afterEach(() => vi.restoreAllMocks());

describe("LogoIdent", () => {
  it("is labelled Theta", () => {
    render(<LogoIdent />);
    expect(screen.getByRole("img", { name: "Theta" })).toBeInTheDocument();
  });

  /** Render, then run the one animation frame the component asked for. */
  const renderAndTick = (ui: React.ReactElement) => {
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});
    const rendered = render(ui);
    act(() => void frame!(performance.now()));
    return rendered;
  };

  it("renders the finished mark when motion is not wanted", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const { container } = renderAndTick(<LogoIdent />);

    // -60 is the clip fully risen: ink through the whole glyph.
    expect(inkClipY(container)).toBe(-60);
    expect(contourOpacity(container)).toBe(0);
  });

  it("renders the finished mark when matchMedia is missing", () => {
    vi.stubGlobal("matchMedia", undefined);
    const { container } = renderAndTick(<LogoIdent />);

    expect(inkClipY(container)).toBe(-60);
  });

  it("stops after that one frame when motion is not wanted", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const raf = vi.fn().mockReturnValue(1);
    vi.stubGlobal("requestAnimationFrame", raf);
    vi.stubGlobal("cancelAnimationFrame", () => {});

    render(<LogoIdent />);
    act(() => void raf.mock.calls[0]![0](performance.now()));

    // One frame asked for, one frame run, nothing scheduled after it.
    expect(raf).toHaveBeenCalledTimes(1);
  });

  it("holds the finished mark when asked to stay still", () => {
    // The invite-only wall passes `still`: a closed door is not a welcome.
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const raf = vi.fn();
    vi.stubGlobal("requestAnimationFrame", raf);
    const { container } = render(<LogoIdent still />);

    expect(raf).not.toHaveBeenCalled();
    expect(inkClipY(container)).toBe(-60);
  });

  it("server-renders the ident's FIRST frame, not its last", () => {
    // No effects on the server: whatever this markup says is what the browser
    // paints until hydration, and it must be where the animation begins.
    const html = renderToStaticMarkup(<LogoIdent />);
    expect(html).toContain('y="500"');
    expect(html).not.toContain('y="-60"');
  });

  it("server-renders the finished mark when asked to stay still", () => {
    expect(renderToStaticMarkup(<LogoIdent still />)).toContain('y="-60"');
  });

  it("starts from an empty contour once it may animate", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    let frame: FrameRequestCallback | undefined;
    vi.stubGlobal("requestAnimationFrame", (cb: FrameRequestCallback) => {
      frame = cb;
      return 1;
    });
    vi.stubGlobal("cancelAnimationFrame", () => {});

    const { container } = render(<LogoIdent />);
    act(() => void frame!(performance.now()));

    // 500 is the clip parked below the glyph — drawn, but not yet inked.
    expect(inkClipY(container)).toBe(500);
    expect(contourOpacity(container)).toBe(1);
  });
});

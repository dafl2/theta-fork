import { describe, it, expect } from "vitest";
import { render, screen, fireEvent, act } from "@testing-library/react";
import { OverlayScrollArea } from "../OverlayScrollArea";

/** jsdom lays nothing out, so give the viewport the sizes a browser would. */
function size(el: HTMLElement, { scrollHeight, clientHeight }: { scrollHeight: number; clientHeight: number }) {
  Object.defineProperty(el, "scrollHeight", { configurable: true, value: scrollHeight });
  Object.defineProperty(el, "clientHeight", { configurable: true, value: clientHeight });
}

function renderArea() {
  render(
    <OverlayScrollArea className="h-40">
      <p>row</p>
    </OverlayScrollArea>,
  );
  return screen.getByText("row").parentElement!.parentElement as HTMLElement;
}

describe("OverlayScrollArea", () => {
  it("draws no handle when the content fits", () => {
    const viewport = renderArea();
    size(viewport, { scrollHeight: 200, clientHeight: 200 });
    act(() => {
      fireEvent.scroll(viewport);
    });

    expect(screen.queryByTestId("overlay-scroll-thumb")).toBeNull();
  });

  it("draws no handle when only the blank space below the last row is out of sight", () => {
    const viewport = renderArea();
    const row = screen.getByText("row");
    const content = row.parentElement as HTMLElement;
    // The last row ends 16px above the content's end: its bottom padding.
    Object.defineProperty(row, "offsetHeight", { configurable: true, value: 20 });
    row.getBoundingClientRect = () => ({ bottom: 200 }) as DOMRect;
    content.getBoundingClientRect = () => ({ bottom: 216 }) as DOMRect;

    size(viewport, { scrollHeight: 215, clientHeight: 200 });
    act(() => {
      fireEvent.scroll(viewport);
    });
    expect(screen.queryByTestId("overlay-scroll-thumb")).toBeNull();

    // More than the blank space hidden: there is something to scroll to.
    size(viewport, { scrollHeight: 240, clientHeight: 200 });
    act(() => {
      fireEvent.scroll(viewport);
    });
    expect(screen.getByTestId("overlay-scroll-thumb")).toBeTruthy();
  });

  it("draws a handle over the content when it overflows, and moves it as the list scrolls", () => {
    const viewport = renderArea();
    size(viewport, { scrollHeight: 800, clientHeight: 200 });
    act(() => {
      fireEvent.scroll(viewport);
    });

    const thumb = screen.getByTestId("overlay-scroll-thumb");
    expect(thumb.getAttribute("aria-hidden")).toBe("true");
    const topAtStart = parseFloat(thumb.style.top);

    viewport.scrollTop = 600;
    act(() => {
      fireEvent.scroll(viewport);
    });
    expect(parseFloat(screen.getByTestId("overlay-scroll-thumb").style.top)).toBeGreaterThan(topAtStart);
  });

  it("scrolls the list when the handle is dragged", () => {
    const viewport = renderArea();
    size(viewport, { scrollHeight: 800, clientHeight: 200 });
    act(() => {
      fireEvent.scroll(viewport);
    });

    const thumb = screen.getByTestId("overlay-scroll-thumb");
    thumb.setPointerCapture = () => {};
    fireEvent.pointerDown(thumb, { button: 0, clientY: 10, pointerId: 1 });
    fireEvent.pointerMove(thumb, { clientY: 60, pointerId: 1 });
    fireEvent.pointerUp(thumb, { pointerId: 1 });

    expect(viewport.scrollTop).toBeGreaterThan(0);
  });

  it("with a fade, fades the end that goes on instead of drawing a handle", () => {
    render(
      <OverlayScrollArea fadeClassName="from-surface">
        <div>
          <p>row</p>
        </div>
      </OverlayScrollArea>,
    );
    const viewport = screen.getByText("row").parentElement!.parentElement!.parentElement as HTMLElement;
    size(viewport, { scrollHeight: 800, clientHeight: 200 });
    act(() => {
      fireEvent.scroll(viewport);
    });
    expect(screen.queryByTestId("overlay-scroll-thumb")).toBeNull();
    expect(screen.queryByTestId("overlay-scroll-fade-top")).toBeNull();
    expect(screen.getByTestId("overlay-scroll-fade-bottom").getAttribute("aria-hidden")).toBe("true");

    viewport.scrollTop = 600;
    act(() => {
      fireEvent.scroll(viewport);
    });
    expect(screen.getByTestId("overlay-scroll-fade-top")).toBeTruthy();
    expect(screen.queryByTestId("overlay-scroll-fade-bottom")).toBeNull();
  });
});

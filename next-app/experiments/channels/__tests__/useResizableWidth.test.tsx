import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useResizableWidth } from "../useResizableWidth";

function Column() {
  const { width, handleProps } = useResizableWidth("test-width", {
    initial: 300,
    min: 200,
    max: 600,
    edge: "right",
  });
  return <div {...handleProps} aria-label="edge" data-width={width} />;
}

const edge = () => screen.getByRole("separator", { name: "edge" });
const width = () => Number(edge().dataset.width);

beforeEach(() => {
  localStorage.clear();
  // jsdom has no pointer capture.
  Element.prototype.setPointerCapture = vi.fn();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("useResizableWidth", () => {
  it("follows a drag and remembers where it ended", () => {
    render(<Column />);
    fireEvent.pointerDown(edge(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 150, pointerId: 1 });
    fireEvent.pointerUp(edge(), { pointerId: 1 });
    expect(width()).toBe(350);
    expect(localStorage.getItem("test-width")).toBe("350");
  });

  it("stops following the pointer when the drag is cancelled, not only on pointerup", () => {
    render(<Column />);
    fireEvent.pointerDown(edge(), { clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 150, pointerId: 1 });
    fireEvent.pointerCancel(edge(), { pointerId: 1 });
    // A later hover with no button held must not resize the column.
    fireEvent.pointerMove(edge(), { clientX: 400, pointerId: 1 });
    expect(width()).toBe(350);
    expect(localStorage.getItem("test-width")).toBe("350");
  });

  it("starts from the width on screen when CSS caps the column narrower than the stored one", () => {
    // 580 remembered from a wide window; this one's `max-w` shows 385.
    localStorage.setItem("test-width", "580");
    render(
      <div data-testid="column">
        <Column />
      </div>,
    );
    vi.spyOn(screen.getByTestId("column"), "getBoundingClientRect").mockReturnValue({ width: 385 } as DOMRect);
    // Nothing moving for 195px of dragging, or for twelve arrow presses, reads as broken.
    fireEvent.keyDown(edge(), { key: "ArrowLeft" });
    expect(width()).toBe(369);
    fireEvent.pointerDown(edge(), { clientX: 400, pointerId: 1 });
    fireEvent.pointerMove(edge(), { clientX: 390, pointerId: 1 });
    expect(width()).toBe(359);
  });

  it("reports the width on screen to assistive tech when CSS caps the column", () => {
    localStorage.setItem("test-width", "580");
    // The column's `max-w` holds it at 385; the observer is how the hook hears of it.
    const observed: ResizeObserverCallback[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          observed.push(cb);
        }
        observe() {}
        disconnect() {}
      },
    );
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 385 } as DOMRect);
    render(
      <div>
        <Column />
      </div>,
    );
    act(() => observed.forEach((cb) => cb([], {} as ResizeObserver)));
    expect(edge()).toHaveAttribute("aria-valuenow", "385");
  });
});

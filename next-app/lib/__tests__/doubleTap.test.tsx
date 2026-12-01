import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import { render, fireEvent, screen } from "@testing-library/react";
import { tapSplitter, DOUBLE_TAP_MS } from "../doubleTap";
import { useDoubleTap } from "../hooks/useDoubleTap";

describe("tapSplitter", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("calls a second tap inside the window a double, and the first tap's single never runs", () => {
    const s = tapSplitter();
    const single = vi.fn();
    expect(s.tap(single, 1000)).toBe(false);
    expect(s.tap(undefined, 1000 + DOUBLE_TAP_MS)).toBe(true);
    vi.advanceTimersByTime(1000);
    expect(single).not.toHaveBeenCalled();
  });

  it("runs a lone tap's single once the window has passed", () => {
    const s = tapSplitter();
    const single = vi.fn();
    s.tap(single, 1000);
    vi.advanceTimersByTime(DOUBLE_TAP_MS - 1);
    expect(single).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(single).toHaveBeenCalledTimes(1);
  });

  it("starts over after a double: a third tap is a first tap again", () => {
    const s = tapSplitter();
    s.tap(undefined, 1000);
    expect(s.tap(undefined, 1100)).toBe(true);
    expect(s.tap(undefined, 1200)).toBe(false);
    // Too slow is two singles.
    expect(s.tap(undefined, 1200 + DOUBLE_TAP_MS + 1)).toBe(false);
  });

  it("cancel drops a waiting single (the card unmounted)", () => {
    const s = tapSplitter();
    const single = vi.fn();
    s.tap(single, 1000);
    s.cancel();
    vi.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(single).not.toHaveBeenCalled();
  });
});

function Card({ enabled = true, onDouble, open }: { enabled?: boolean; onDouble: () => void; open: (i: number) => void }) {
  const d = useDoubleTap(enabled, onDouble);
  return (
    <div data-testid="card" {...d.bind}>
      <p>Body text</p>
      <a href="#x">a link</a>
      <button type="button" onClick={d.later(() => open(0))}>
        picture
      </button>
    </div>
  );
}

/** One tap: the pointerdown that says what did it, then the click. */
function tap(el: Element, pointerType = "touch") {
  fireEvent.pointerDown(el, { pointerType, clientX: 10, clientY: 10 });
  fireEvent.click(el);
}

describe("useDoubleTap (opens the reaction bar)", () => {
  beforeEach(() => vi.useFakeTimers());
  afterEach(() => vi.useRealTimers());

  it("a touch double-tap on the body opens the bar once", () => {
    const onDouble = vi.fn();
    render(<Card onDouble={onDouble} open={vi.fn()} />);
    const body = screen.getByText("Body text");
    tap(body);
    tap(body);
    expect(onDouble).toHaveBeenCalledTimes(1);
  });

  it("a mouse double-click does nothing (it selects a word)", () => {
    const onDouble = vi.fn();
    render(<Card onDouble={onDouble} open={vi.fn()} />);
    const body = screen.getByText("Body text");
    tap(body, "mouse");
    tap(body, "mouse");
    expect(onDouble).not.toHaveBeenCalled();
  });

  it("does nothing for a reader who may not react", () => {
    const onDouble = vi.fn();
    render(<Card enabled={false} onDouble={onDouble} open={vi.fn()} />);
    const body = screen.getByText("Body text");
    tap(body);
    tap(body);
    expect(onDouble).not.toHaveBeenCalled();
  });

  it("taps on a link never count", () => {
    const onDouble = vi.fn();
    render(<Card onDouble={onDouble} open={vi.fn()} />);
    const link = screen.getByText("a link");
    tap(link);
    tap(link);
    expect(onDouble).not.toHaveBeenCalled();
  });

  it("a touch tap on a picture opens it after the window; a double-tap on it opens the bar instead", () => {
    const onDouble = vi.fn();
    const open = vi.fn();
    render(<Card onDouble={onDouble} open={open} />);
    const picture = screen.getByText("picture");
    tap(picture);
    expect(open).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DOUBLE_TAP_MS);
    expect(open).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(1000);
    tap(picture);
    tap(picture);
    vi.advanceTimersByTime(1000);
    expect(open).toHaveBeenCalledTimes(1);
    expect(onDouble).toHaveBeenCalledTimes(1);
  });

  it("a picture opens at once for a mouse, and when there is no bar to open", () => {
    const open = vi.fn();
    const { rerender } = render(<Card onDouble={vi.fn()} open={open} />);
    tap(screen.getByText("picture"), "mouse");
    expect(open).toHaveBeenCalledTimes(1);
    rerender(<Card enabled={false} onDouble={vi.fn()} open={open} />);
    tap(screen.getByText("picture"));
    expect(open).toHaveBeenCalledTimes(2);
  });
});

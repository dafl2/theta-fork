import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useTouchOpen } from "../useTouchOpen";
import { LONG_PRESS_MS } from "../useLongPress";
import { DOUBLE_TAP_MS } from "@/lib/doubleTap";
import { Notice } from "@/components/Notice";
import { plainTextOf } from "@/lib/plainText";

const push = vi.fn();
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));

function Card({ href = "/grupper/a/opslag/1" }: { href?: string | null }) {
  const touch = useTouchOpen({ href, text: () => "Hej med dig", copiedLabel: "Kopieret" });
  return (
    <>
      <div data-testid="card" {...touch.bind}>
        <p>Hej med dig</p>
        <button type="button">Reagér</button>
      </div>
      <Notice notice={touch.notice} />
    </>
  );
}

/** A finger's tap: what a browser fires for one. */
function tap(el: Element) {
  fireEvent.pointerDown(el, { pointerType: "touch" });
  fireEvent.pointerUp(el, { pointerType: "touch" });
  fireEvent.click(el);
}

beforeEach(() => push.mockReset());
afterEach(() => vi.useRealTimers());

describe("useTouchOpen: a finger on a post or a comment (Thea, 2026-11-24)", () => {
  it("opens it on a tap, once the double-tap window has passed", () => {
    vi.useFakeTimers();
    render(<Card />);
    tap(screen.getByText("Hej med dig"));
    expect(push).not.toHaveBeenCalled();
    act(() => vi.advanceTimersByTime(DOUBLE_TAP_MS));
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith("/grupper/a/opslag/1");
  });

  it("does nothing at all on a double tap", () => {
    vi.useFakeTimers();
    render(<Card />);
    const text = screen.getByText("Hej med dig");
    tap(text);
    tap(text);
    act(() => vi.advanceTimersByTime(DOUBLE_TAP_MS * 2));
    expect(push).not.toHaveBeenCalled();
  });

  it("leaves a mouse's click, and a tap on a button inside, alone", () => {
    render(<Card />);
    fireEvent.pointerDown(screen.getByText("Hej med dig"), { pointerType: "mouse" });
    fireEvent.click(screen.getByText("Hej med dig"));
    tap(screen.getByRole("button", { name: "Reagér" }));
    expect(push).not.toHaveBeenCalled();
  });

  it("does nothing on a tap where there is nowhere to go (its own page)", () => {
    render(<Card href={null} />);
    tap(screen.getByText("Hej med dig"));
    expect(push).not.toHaveBeenCalled();
  });

  it("copies the text on a hold, says so, and does not open it", async () => {
    vi.useFakeTimers();
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { clipboard: { writeText } });
    render(<Card />);
    const text = screen.getByText("Hej med dig");
    fireEvent.pointerDown(text, { pointerType: "touch", clientX: 5, clientY: 5 });
    await act(async () => {
      vi.advanceTimersByTime(LONG_PRESS_MS);
    });
    // Copied as the finger lifts, inside the gesture (Safari refuses a timer's write).
    expect(writeText).not.toHaveBeenCalled();
    fireEvent.pointerUp(text, { pointerType: "touch" });
    fireEvent.click(text);
    await act(async () => {});
    expect(writeText).toHaveBeenCalledWith("Hej med dig");
    expect(push).not.toHaveBeenCalled();
    expect(screen.getByRole("status")).toHaveTextContent("Kopieret");
  });
});

describe("plainTextOf", () => {
  it("keeps the words, a paragraph a line, and leaves pictures and previews out", () => {
    expect(plainTextOf('<p>Hej <b>alle</b><br>to</p><p>tre</p><img alt="x"><aside class="onebox">link</aside>')).toBe(
      "Hej alle\nto\n\ntre",
    );
  });
});

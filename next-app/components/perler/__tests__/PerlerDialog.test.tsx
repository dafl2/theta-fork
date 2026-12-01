import { StrictMode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { DRAFT_KEY, SIZE, emptyBoard, index, place, serializeDraft } from "@/lib/perler/board";
import { PerlerDialog } from "../PerlerDialog";

// The browser rasterises the PNG; jsdom has no canvas, so the file is a stand-in.
const boardToPng = vi.fn(async () => new File(["png"], "perler.png", { type: "image/png" }));
vi.mock("@/lib/perler/png", () => ({ boardToPng: (...a: unknown[]) => boardToPng(...(a as [])) }));

const RED = 4;

function open(props: Partial<Parameters<typeof PerlerDialog>[0]> = {}) {
  const onClose = vi.fn();
  const onUse = vi.fn();
  render(<PerlerDialog open onClose={onClose} onUse={onUse} {...props} />);
  return { onClose, onUse, board: screen.getByRole("application", { name: /Perleplade/ }) };
}

/** Pegs drawn on the board: an empty peg is a small grey circle, a bead a disc with a gradient over it. */
const beadCount = (board: Element) => board.querySelectorAll('circle[fill^="url("]').length;

beforeEach(() => localStorage.clear());
afterEach(() => vi.useRealTimers());

describe("PerlerDialog", () => {
  it("renders nothing while closed", () => {
    render(<PerlerDialog open={false} onClose={vi.fn()} onUse={vi.fn()} />);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("opens on an empty board with nothing to use yet", () => {
    const { board } = open();
    expect(screen.getByRole("dialog", { name: "Lav med perler" })).toBeDefined();
    expect(beadCount(board)).toBe(0);
    expect(screen.getByRole("button", { name: "Brug som emoji" })).toHaveProperty("disabled", true);
  });

  it("names every colour and says which one is in hand", () => {
    open();
    expect(screen.getByRole("button", { name: "Rød", pressed: true })).toBeDefined();
    fireEvent.click(screen.getByRole("button", { name: "Gul" }));
    expect(screen.getByRole("button", { name: "Gul", pressed: true })).toBeDefined();
    expect(screen.getByRole("button", { name: "Rød", pressed: false })).toBeDefined();
  });

  describe("with a pointer", () => {
    // 16.6 units (16 pegs + a 0.3 rim each side) over 166px: 10px a unit.
    const at = (board: Element, row: number, col: number) => {
      (board as SVGSVGElement).getBoundingClientRect = () =>
        ({ left: 0, top: 0, width: 166, height: 166, right: 166, bottom: 166, x: 0, y: 0 }) as DOMRect;
      return { clientX: (col + 0.3 + 0.5) * 10, clientY: (row + 0.3 + 0.5) * 10, button: 0, pointerId: 1 };
    };

    it("places a bead where it taps, recolours another colour, and picks off its own", () => {
      const { board } = open();
      fireEvent.pointerDown(board, at(board, 2, 3));
      fireEvent.pointerUp(board, at(board, 2, 3));
      expect(beadCount(board)).toBe(1);
      expect(board.querySelector(`circle[fill$="g${RED})"]`)).not.toBeNull();

      fireEvent.click(screen.getByRole("button", { name: "Gul" }));
      fireEvent.pointerDown(board, at(board, 2, 3));
      fireEvent.pointerUp(board, at(board, 2, 3));
      expect(beadCount(board)).toBe(1);
      expect(board.querySelector(`circle[fill$="g${RED})"]`)).toBeNull();

      fireEvent.pointerDown(board, at(board, 2, 3));
      fireEvent.pointerUp(board, at(board, 2, 3));
      expect(beadCount(board)).toBe(0);
    });

    // Like a real pegboard: one bead per press, however far the pointer moves.
    it("places one bead per press and draws no line when dragged", () => {
      const { board } = open();
      fireEvent.pointerDown(board, at(board, 5, 0));
      fireEvent.pointerMove(board, at(board, 5, 3));
      fireEvent.pointerMove(board, at(board, 5, 6));
      fireEvent.pointerUp(board, at(board, 5, 6));
      expect(beadCount(board)).toBe(1);
      fireEvent.pointerDown(board, at(board, 5, 6));
      fireEvent.pointerUp(board, at(board, 5, 6));
      expect(beadCount(board)).toBe(2);
      fireEvent.click(screen.getByRole("button", { name: "Fortryd" }));
      expect(beadCount(board)).toBe(1);
    });

    it("irons while the hot iron is held down, as one undo step", () => {
      vi.useFakeTimers();
      const { board } = open();
      fireEvent.pointerDown(board, at(board, 8, 8));
      fireEvent.pointerUp(board, at(board, 8, 8));
      fireEvent.click(screen.getByRole("button", { name: "Læg bagepapir på" }));
      fireEvent.click(screen.getByRole("button", { name: "Tænd strygejernet" }));
      act(() => vi.advanceTimersByTime(2000));
      const hole = () => Number(board.querySelector('mask circle[fill="#000"]')!.getAttribute("r"));
      const loose = hole();
      fireEvent.pointerDown(board, at(board, 8, 8));
      act(() => vi.advanceTimersByTime(600));
      fireEvent.pointerUp(board, at(board, 8, 8));
      const ironed = hole();
      expect(ironed).toBeLessThan(loose);
      // Released, it melts no further.
      act(() => vi.advanceTimersByTime(600));
      expect(hole()).toBe(ironed);
      fireEvent.click(screen.getByRole("button", { name: "Fortryd" }));
      expect(hole()).toBe(loose);
    });

    it("won't place beads through the baking paper", () => {
      const { board } = open();
      fireEvent.click(screen.getByRole("button", { name: "Læg bagepapir på" }));
      fireEvent.pointerDown(board, at(board, 1, 1));
      expect(beadCount(board)).toBe(0);
      expect(screen.getByRole("status").textContent).toBe("Tag bagepapiret af for at sætte perler.");
    });
  });

  describe("with the keyboard", () => {
    it("moves a cursor with the arrows and places with Space", () => {
      const { board } = open();
      fireEvent.keyDown(board, { key: "ArrowUp" });
      fireEvent.keyDown(board, { key: " " });
      expect(beadCount(board)).toBe(1);
      fireEvent.keyDown(board, { key: "ArrowLeft" });
      fireEvent.keyDown(board, { key: "Enter" });
      expect(beadCount(board)).toBe(2);
      // Space on a bead of the colour in hand picks it off.
      fireEvent.keyDown(board, { key: " " });
      expect(beadCount(board)).toBe(1);
      fireEvent.keyDown(board, { key: "z", ctrlKey: true });
      expect(beadCount(board)).toBe(2);
    });

    it("asks for the iron to be switched on before I irons", () => {
      const { board } = open();
      fireEvent.keyDown(board, { key: "i" });
      expect(screen.getByRole("status").textContent).toBe("Tænd strygejernet først.");
    });

    it("heats the iron up, then irons with I; without paper the beads stick to it", () => {
      vi.useFakeTimers();
      const { board } = open();
      fireEvent.keyDown(board, { key: " " });
      expect(beadCount(board)).toBe(1);
      fireEvent.click(screen.getByRole("button", { name: "Tænd strygejernet" }));
      expect(screen.getByRole("status").textContent).toBe("Strygejernet varmer op …");
      fireEvent.keyDown(board, { key: "i" });
      expect(beadCount(board)).toBe(1);
      act(() => vi.advanceTimersByTime(2000));
      expect(screen.getByRole("status").textContent).toMatch(/^Strygejernet er varmt/);
      fireEvent.keyDown(board, { key: "i" });
      expect(beadCount(board)).toBe(0);
      expect(screen.getByRole("status").textContent).toMatch(/^Av! Perlerne sidder fast/);
      fireEvent.click(screen.getByRole("button", { name: "Fortryd" }));
      expect(beadCount(board)).toBe(1);
    });

    it("melts the beads under paper instead", () => {
      vi.useFakeTimers();
      const { board } = open();
      fireEvent.keyDown(board, { key: " " });
      fireEvent.click(screen.getByRole("button", { name: "Læg bagepapir på" }));
      fireEvent.click(screen.getByRole("button", { name: "Tænd strygejernet" }));
      act(() => vi.advanceTimersByTime(2000));
      const hole = () => Number(board.querySelector('mask circle[fill="#000"]')!.getAttribute("r"));
      const before = hole();
      fireEvent.keyDown(board, { key: "i" });
      expect(beadCount(board)).toBe(1);
      expect(hole()).toBeLessThan(before);
    });
  });

  describe("the draft", () => {
    it("comes back when the dialog opens again", () => {
      localStorage.setItem(DRAFT_KEY, serializeDraft(place(emptyBoard(), [index(0, 0), index(SIZE - 1, SIZE - 1)], RED)));
      const { board } = open();
      expect(beadCount(board)).toBe(2);
    });

    it("is saved even when the dialog closes before the save was due", () => {
      const { board } = open();
      fireEvent.keyDown(board, { key: " " });
      cleanup();
      expect(localStorage.getItem(DRAFT_KEY)).toContain(String(RED));
    });

    it("is saved as the board changes, and cleared when it is emptied", () => {
      vi.useFakeTimers();
      const { board } = open();
      fireEvent.keyDown(board, { key: " " });
      act(() => vi.advanceTimersByTime(400));
      expect(localStorage.getItem(DRAFT_KEY)).toContain(String(RED));
      fireEvent.click(screen.getByRole("button", { name: "Tøm pladen" }));
      act(() => vi.advanceTimersByTime(400));
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    });
  });

  it("hands the finished picture over and closes", async () => {
    const { board, onClose, onUse } = open();
    fireEvent.keyDown(board, { key: " " });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Brug som emoji" }));
    });
    expect(boardToPng).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalled();
    expect(onUse).toHaveBeenCalledWith(expect.objectContaining({ name: "perler.png", type: "image/png" }));
  });

  // React StrictMode (next dev) mounts, cleans up and mounts again.
  it("still hands the picture over under StrictMode", async () => {
    const onUse = vi.fn();
    render(
      <StrictMode>
        <PerlerDialog open onClose={vi.fn()} onUse={onUse} />
      </StrictMode>,
    );
    fireEvent.keyDown(screen.getByRole("application", { name: /Perleplade/ }), { key: " " });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Brug som emoji" }));
    });
    expect(onUse).toHaveBeenCalledTimes(1);
  });

  it("says so when the picture can't be made, and stays open", async () => {
    boardToPng.mockRejectedValueOnce(new Error("no canvas"));
    const { board, onClose, onUse } = open();
    fireEvent.keyDown(board, { key: " " });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Brug som emoji" }));
    });
    expect(screen.getByText("Billedet kunne ikke laves. Prøv igen.")).toBeDefined();
    expect(onClose).not.toHaveBeenCalled();
    expect(onUse).not.toHaveBeenCalled();
  });
});

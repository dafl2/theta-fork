import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RichContent } from "../../RichContent";

const reduce = (on: boolean) =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: on && q.includes("reduce"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

describe("a GIF's pause button (WCAG 2.2.2)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("sits beside the button that opens the picture, and pauses and plays", () => {
    reduce(false);
    const open = vi.fn();
    render(<RichContent html="" images={["/a.gif"]} gridImages={[{ gif: "/a-card.gif" }]} onImageClick={open} />);
    const pause = screen.getByRole("button", { name: "Sæt GIF på pause" });
    const show = screen.getByRole("button", { name: "Vis billede 1" });
    expect(show.contains(pause)).toBe(false);
    fireEvent.click(pause);
    expect(open).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Afspil GIF" })).toBeInTheDocument();
    fireEvent.click(show);
    expect(open).toHaveBeenCalledWith(0);
  });

  it("starts paused for someone who asked for less motion", () => {
    reduce(true);
    render(<RichContent html="" images={["/a.gif"]} gridImages={[{ gif: "/a-card.gif" }]} onImageClick={() => {}} />);
    expect(screen.getByRole("button", { name: "Afspil GIF" })).toBeInTheDocument();
  });
});

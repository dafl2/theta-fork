import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { Switch } from "../ui/Switch";

describe("Switch", () => {
  it("is a named switch that reports and flips its state", () => {
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} aria-label="Push" />);
    const sw = screen.getByRole("switch", { name: "Push" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("does nothing while disabled", () => {
    const onChange = vi.fn();
    render(<Switch checked onChange={onChange} disabled aria-label="Push" />);
    fireEvent.click(screen.getByRole("switch"));
    expect(onChange).not.toHaveBeenCalled();
  });

  it("draws itself in system colours in high contrast, so it is never invisible", () => {
    render(<Switch checked={false} onChange={() => {}} aria-label="Push" />);
    const sw = screen.getByRole("switch");
    expect(sw.className).toContain("forced-colors:forced-color-adjust-none");
    // The edge needs its style class too — the class merger once dropped it
    // as a "duplicate" of a width class, leaving a colour with no outline.
    expect(sw.className.split(" ")).toContain("forced-colors:outline");
    expect(sw.className).toContain("forced-colors:outline-[color:ButtonText]");
    expect(sw.querySelector("span")?.className).toContain("forced-colors:bg-[color:ButtonText]");
  });
});

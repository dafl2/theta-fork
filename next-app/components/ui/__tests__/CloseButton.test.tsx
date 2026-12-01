import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import { CloseButton } from "../CloseButton";

describe("CloseButton", () => {
  it("is named Luk and runs onClick", () => {
    const onClick = vi.fn();
    render(<CloseButton onClick={onClick} />);
    const button = screen.getByRole("button", { name: "Luk" });
    expect(button).toHaveAttribute("type", "button");
    fireEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("is named Close in English", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <CloseButton onClick={() => {}} />
      </LocaleProvider>,
    );
    expect(screen.getByRole("button", { name: "Close" })).toBeDefined();
  });

  it("is a 32px circle pulled back to its 12px cross, with a focus outline high contrast keeps", () => {
    render(<CloseButton onClick={() => {}} />);
    const button = screen.getByRole("button", { name: "Luk" });
    const cls = button.className;
    expect(cls).toContain("size-8");
    // Its top on the padding's top edge: the content box's top-right corner.
    expect(cls).toContain("self-start");
    expect(cls).toContain("rounded-full");
    // (32 − 12) / 2 = 10px = 2.5: the layout box is the cross itself.
    expect(cls).toContain("-m-2.5");
    const svg = button.querySelector("svg")!;
    expect(svg).toHaveAttribute("width", "12");
    // The strokes reach the viewBox edge: endpoints 1px in, round caps of 1px.
    expect(svg).toHaveAttribute("viewBox", "0 0 14 14");
    expect(svg).toHaveAttribute("stroke-width", "2");
    expect(svg.querySelector("path")).toHaveAttribute("d", "M13 1 1 13M1 1l12 12");
    expect(cls).toContain("hover:bg-muted");
    expect(cls).toContain("focus-visible:outline-2");
    expect(cls).not.toMatch(/\bring-/);
  });

  it("lets a caller re-place the cross on its title line", () => {
    render(<CloseButton onClick={() => {}} className="-mt-1.5" />);
    const cls = screen.getByRole("button").className;
    expect(cls).toContain("-m-2.5");
    expect(cls).toContain("-mt-1.5");
  });
});

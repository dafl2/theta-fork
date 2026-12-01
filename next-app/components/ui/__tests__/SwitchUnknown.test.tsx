import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Switch } from "../Switch";

/** A switch whose setting has not loaded claims neither on nor off. */
describe("Switch, not known yet", () => {
  it("draws no knob and cannot be pressed, then shows its state", () => {
    const onChange = vi.fn();
    const { rerender, container } = render(<Switch checked unknown onChange={onChange} aria-label="E-mail" />);
    const sw = screen.getByRole("switch", { name: "E-mail" });
    expect(sw.getAttribute("aria-checked")).toBe("false");
    expect(sw.getAttribute("aria-busy")).toBe("true");
    expect(container.querySelector("span")).toBeNull();
    fireEvent.click(sw);
    expect(onChange).not.toHaveBeenCalled();

    rerender(<Switch checked onChange={onChange} aria-label="E-mail" />);
    expect(sw.getAttribute("aria-checked")).toBe("true");
    expect(container.querySelector("span")?.className).toContain("animate-fade-in");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(false);
  });
});

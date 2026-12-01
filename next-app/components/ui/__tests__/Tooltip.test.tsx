import { describe, expect, it } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Tooltip } from "../Tooltip";

/** WCAG 1.4.13: dismissible, hoverable, persistent. */
describe("Tooltip", () => {
  const setup = () => {
    render(
      <Tooltip label="Sådan virker Anbefalet">
        <button>?</button>
      </Tooltip>,
    );
    const tip = screen.getByRole("tooltip");
    const wrapper = tip.parentElement!;
    return { tip, wrapper };
  };

  it("shows on hover and on keyboard focus, and lets presses through while hidden", () => {
    const { tip, wrapper } = setup();
    expect(tip).not.toHaveAttribute("data-shown");
    expect(tip).toHaveClass("pointer-events-none");
    fireEvent.pointerEnter(wrapper);
    expect(tip).toHaveAttribute("data-shown");
    expect(tip).not.toHaveClass("pointer-events-none");
    fireEvent.pointerLeave(wrapper);
    expect(tip).not.toHaveAttribute("data-shown");
    act(() => screen.getByRole("button").focus());
    expect(tip).toHaveAttribute("data-shown");
  });

  it("hides on Escape wherever focus is, until the pointer has left and come back", () => {
    const { tip, wrapper } = setup();
    fireEvent.pointerEnter(wrapper);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(tip).not.toHaveAttribute("data-shown");
    fireEvent.pointerLeave(wrapper);
    fireEvent.pointerEnter(wrapper);
    expect(tip).toHaveAttribute("data-shown");
  });

  it("can be hovered: shown, the label takes the pointer, and it sits inside the trigger's wrapper with the gap as its own padding", () => {
    const { tip, wrapper } = setup();
    fireEvent.pointerEnter(wrapper);
    expect(wrapper.contains(tip)).toBe(true);
    expect(tip).not.toHaveClass("pointer-events-none");
    expect(tip.className).toMatch(/\bpb-1\.5\b/);
    expect(tip.className).not.toMatch(/\bmb-/);
  });

  // It takes the key from nothing (useHoverEscape): whatever else is open answers the same Escape.
  it("hides on Escape and leaves the key for everything else", () => {
    const { tip, wrapper } = setup();
    let heard = 0;
    const other = (e: KeyboardEvent) => {
      if (!e.defaultPrevented) heard++;
    };
    document.addEventListener("keydown", other);
    fireEvent.pointerEnter(wrapper);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(tip).not.toHaveAttribute("data-shown");
    expect(heard).toBe(1);
    document.removeEventListener("keydown", other);
  });

  it("hides on Escape though another listener stops the key", () => {
    const { tip, wrapper } = setup();
    const picker = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopPropagation();
    };
    document.addEventListener("keydown", picker, true);
    fireEvent.pointerEnter(wrapper);
    fireEvent.keyDown(document.body, { key: "Escape" });
    expect(tip).not.toHaveAttribute("data-shown");
    document.removeEventListener("keydown", picker, true);
  });

  it("does not show for a touch: a tap left the label over the page", () => {
    const { tip, wrapper } = setup();
    fireEvent.pointerEnter(wrapper, { pointerType: "touch" });
    expect(tip).not.toHaveAttribute("data-shown");
  });
});

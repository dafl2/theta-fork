import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Segmented } from "../Segmented";

describe("Segmented", () => {
  it("is one named group with one pressed option, and reports the choice", () => {
    const onChange = vi.fn();
    render(
      <Segmented
        label="Vis begivenheder"
        value="upcoming"
        onChange={onChange}
        options={[
          { value: "upcoming", label: "Kommende" },
          { value: "past", label: "Tidligere" },
        ]}
      />,
    );
    expect(screen.getByRole("group", { name: "Vis begivenheder" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Kommende" })).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByRole("button", { name: "Tidligere" })).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(screen.getByRole("button", { name: "Tidligere" }));
    expect(onChange).toHaveBeenCalledWith("past");
  });

  /**
   * Udseende (OSO-1243): too narrow, the options go onto more rows, each a
   * whole word ("Norm/al" was a word broken inside), and the chosen one is lit
   * by its own ground, since the sliding chip moves along one row only.
   */
  it("wraps whole options onto rows, the chosen one lit by itself", () => {
    // The second option a row down.
    const top = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return this.tagName === "BUTTON" && this.getAttribute("aria-checked") === "true" ? 34 : 0;
    });
    render(<TextSize />);
    const group = screen.getByRole("radiogroup", { name: "Tekststørrelse" });
    expect(group).toHaveClass("flex-wrap", "inline-flex");
    const chosen = screen.getByRole("radio", { name: "Normal" });
    expect(chosen).toHaveAttribute("aria-checked", "true");
    expect(chosen).toHaveClass("whitespace-nowrap", "bg-surface");
    expect(group.querySelector("span[aria-hidden]")).toBeNull();
    top.mockRestore();
  });

  it("wrapping but on one row, the chip still slides", () => {
    render(<TextSize />);
    const group = screen.getByRole("radiogroup", { name: "Tekststørrelse" });
    expect(group.querySelector("span[aria-hidden]")).not.toBeNull();
    expect(screen.getByRole("radio", { name: "Normal" })).not.toHaveClass("bg-surface");
  });

  it("marks an option in another language with its own language (WCAG 3.1.2)", () => {
    render(
      <Segmented
        radio
        label="Sprog"
        value="da"
        onChange={() => {}}
        options={[
          { value: "da", label: "Dansk", lang: "da" },
          { value: "en", label: "English", lang: "en" },
        ]}
      />,
    );
    expect(screen.getByRole("radio", { name: "English" })).toHaveAttribute("lang", "en");
    expect(screen.getByRole("radio", { name: "Dansk" })).toHaveAttribute("lang", "da");
  });

  it("as a radio group is one Tab stop, and the arrow keys move the choice (WCAG 2.1.1)", () => {
    const onChange = vi.fn();
    render(
      <Segmented
        radio
        label="Tema"
        value="light"
        onChange={onChange}
        options={[
          { value: "light", label: "Lys" },
          { value: "dark", label: "Mørk" },
          { value: "system", label: "System" },
        ]}
      />,
    );
    const light = screen.getByRole("radio", { name: "Lys" });
    expect(light).not.toHaveAttribute("tabindex");
    expect(screen.getByRole("radio", { name: "Mørk" })).toHaveAttribute("tabindex", "-1");
    fireEvent.keyDown(light, { key: "ArrowRight" });
    expect(onChange).toHaveBeenLastCalledWith("dark");
    expect(screen.getByRole("radio", { name: "Mørk" })).toHaveFocus();
    fireEvent.keyDown(light, { key: "ArrowLeft" });
    expect(onChange).toHaveBeenLastCalledWith("system");
  });

  it("keeps a Tab stop while no option is chosen", () => {
    render(
      <Segmented
        radio
        label="Tema"
        value={"unknown" as "light"}
        onChange={() => {}}
        options={[
          { value: "light", label: "Lys" },
          { value: "dark", label: "Mørk" },
        ]}
      />,
    );
    expect(screen.getByRole("radio", { name: "Lys" })).not.toHaveAttribute("tabindex");
    expect(screen.getByRole("radio", { name: "Mørk" })).toHaveAttribute("tabindex", "-1");
  });

  it("with arrowsSelect off, an arrow only moves and Enter-clicks choose; Alt+arrow is left to the browser", () => {
    const onChange = vi.fn();
    render(
      <Segmented
        radio
        arrowsSelect={false}
        label="Sprog"
        value="da"
        onChange={onChange}
        options={[
          { value: "da", label: "Dansk" },
          { value: "en", label: "English" },
        ]}
      />,
    );
    const dansk = screen.getByRole("radio", { name: "Dansk" });
    fireEvent.keyDown(dansk, { key: "ArrowRight", altKey: true });
    expect(dansk).not.toHaveFocus();
    fireEvent.keyDown(dansk, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "English" })).toHaveFocus();
    expect(onChange).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("radio", { name: "English" }));
    expect(onChange).toHaveBeenCalledWith("en");
  });
});

function TextSize() {
  return (
    <Segmented
      radio
      wrap
      label="Tekststørrelse"
      value="normal"
      onChange={() => {}}
      options={[
        { value: "small", label: "Lille" },
        { value: "normal", label: "Normal" },
      ]}
    />
  );
}

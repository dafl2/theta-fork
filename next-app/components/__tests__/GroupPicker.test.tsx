import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { GroupPicker, type PickerGroup } from "../GroupPicker";

/** OSO-1488: choosing groups from a list, by keyboard as well as by pointer. */

const ALFA = { id: 10, name: "Alfa", memberCount: 12 } as PickerGroup;
const BETA = { id: 20, name: "Beta", memberCount: 1 } as PickerGroup;
const GAMMA = { id: 30, name: "Gamma" } as PickerGroup;

function Harness({ initial = [], onChange, ...props }: Partial<React.ComponentProps<typeof GroupPicker>> & { initial?: number[] }) {
  const [value, setValue] = useState<number[]>(initial);
  return (
    <GroupPicker
      label="Find en gruppe"
      options={[ALFA, BETA, GAMMA]}
      {...props}
      value={value as never}
      onChange={(ids) => {
        setValue(ids);
        onChange?.(ids);
      }}
    />
  );
}

const field = () => screen.getByRole("combobox", { name: "Find en gruppe" });
const options = () => within(screen.getByRole("listbox", { name: "Forslag" })).getAllByRole("option");

describe("GroupPicker", () => {
  it("offers the groups on focus, with their member count, and narrows them as you type", () => {
    render(<Harness />);
    fireEvent.focus(field());
    expect(field()).toHaveAttribute("aria-expanded", "true");
    expect(options()).toHaveLength(3);
    expect(options()[0]).toHaveTextContent("12 medlemmer");
    expect(options()[1]).toHaveTextContent("1 medlem");

    fireEvent.change(field(), { target: { value: "be" } });
    expect(options()).toHaveLength(1);
    expect(options()[0]).toHaveAccessibleName(/^Beta/);

    fireEvent.change(field(), { target: { value: "zz" } });
    expect(screen.getByRole("status")).toHaveTextContent("Ingen grupper fundet");
  });

  it("moves with the arrows, takes the highlighted one on Enter and shows it as a chip", () => {
    const onChange = vi.fn();
    render(<Harness onChange={onChange} />);
    fireEvent.focus(field());
    expect(field()).toHaveAttribute("aria-activedescendant", options()[0]!.id);
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    expect(field()).toHaveAttribute("aria-activedescendant", options()[1]!.id);
    expect(options()[1]).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(field(), { key: "ArrowUp" });
    fireEvent.keyDown(field(), { key: "ArrowUp" });
    // Round the top to the bottom.
    expect(field()).toHaveAttribute("aria-activedescendant", options()[2]!.id);
    fireEvent.keyDown(field(), { key: "Enter" });

    expect(onChange).toHaveBeenLastCalledWith([30]);
    expect(screen.getByRole("button", { name: "Fjern Gamma" })).toBeDefined();
    // A chosen group is not offered again.
    expect(options().map((o) => o.textContent)).not.toContain(expect.stringContaining("Gamma"));
  });

  it("keeps the caret in the field when a row is picked with the pointer", () => {
    render(<Harness />);
    fireEvent.focus(field());
    // `fireEvent` answers false when the default (moving focus to the row) was prevented.
    expect(fireEvent.mouseDown(options()[0]!)).toBe(false);
  });

  it("closes on Escape and leaves the caret in the field", () => {
    render(<Harness />);
    field().focus();
    fireEvent.focus(field());
    fireEvent.keyDown(document.activeElement!, { key: "Escape" });
    expect(field()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).toBeNull();
    expect(document.activeElement).toBe(field());
  });

  it("removes a chip with its ✕, and gives the focus back to the field", () => {
    const onChange = vi.fn();
    render(<Harness initial={[10, 20]} onChange={onChange} />);
    fireEvent.click(screen.getByRole("button", { name: "Fjern Alfa" }));
    expect(onChange).toHaveBeenLastCalledWith([20]);
    expect(document.activeElement).toBe(field());
  });

  it("keeps an id it cannot name, and a fixed chip has no ✕", () => {
    const onChange = vi.fn();
    render(
      <Harness
        initial={[99, 77, 10]}
        named={[{ id: 77, name: "Hemmelig" } as PickerGroup]}
        fixed={(id) => id === 77}
        onChange={onChange}
      />,
    );
    expect(screen.getByText("Hemmelig")).toBeDefined();
    expect(screen.queryByRole("button", { name: "Fjern Hemmelig" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Fjern Alfa" }));
    expect(onChange).toHaveBeenLastCalledWith([99, 77]);
  });

  it("names why an option cannot be picked, and does not pick it", () => {
    const onChange = vi.fn();
    render(<Harness disabledReason={(g) => (g.id === 20 ? "Kun for medlemmer" : null)} onChange={onChange} />);
    fireEvent.focus(field());
    const beta = options()[1]!;
    expect(beta).toHaveAttribute("aria-disabled", "true");
    expect(beta).toHaveTextContent("Kun for medlemmer");
    fireEvent.click(beta);
    fireEvent.keyDown(field(), { key: "ArrowDown" });
    fireEvent.keyDown(field(), { key: "Enter" });
    expect(onChange).not.toHaveBeenCalled();
  });

  it("stops at its maximum and says so", () => {
    const onChange = vi.fn();
    render(<Harness initial={[10]} max={1} onChange={onChange} />);
    fireEvent.focus(field());
    expect(options()[0]).toHaveTextContent("Du kan højst vælge 1 grupper.");
    fireEvent.click(options()[0]!);
    expect(onChange).not.toHaveBeenCalled();
  });

  it("closes its list when the focus leaves the field", () => {
    render(
      <>
        <Harness />
        <button type="button">Næste</button>
      </>,
    );
    fireEvent.focus(field());
    expect(field()).toHaveAttribute("aria-expanded", "true");
    fireEvent.blur(field(), { relatedTarget: screen.getByRole("button", { name: "Næste" }) });
    expect(field()).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("listbox")).toBeNull();
  });
});

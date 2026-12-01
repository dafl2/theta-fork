import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { PasswordInput } from "../PasswordInput";

describe("PasswordInput", () => {
  it("shows and hides what was typed, and says whether it is showing", () => {
    render(<PasswordInput placeholder="Adgangskode" defaultValue="hemmelig" />);
    const field = screen.getByPlaceholderText("Adgangskode");
    const eye = screen.getByRole("button", { name: "Vis adgangskode" });
    expect(field).toHaveAttribute("type", "password");
    expect(eye).toHaveAttribute("aria-pressed", "false");
    fireEvent.click(eye);
    expect(field).toHaveAttribute("type", "text");
    expect(field).toHaveValue("hemmelig");
    expect(eye).toHaveAttribute("aria-pressed", "true");
    fireEvent.click(eye);
    expect(field).toHaveAttribute("type", "password");
  });

  it("keeps the caret where it was, so the next letter lands at the end", () => {
    render(<PasswordInput placeholder="Adgangskode" defaultValue="hemmelig" />);
    const field = screen.getByPlaceholderText("Adgangskode") as HTMLInputElement;
    field.focus();
    field.setSelectionRange(8, 8);
    fireEvent.click(screen.getByRole("button", { name: "Vis adgangskode" }));
    expect([field.selectionStart, field.selectionEnd]).toEqual([8, 8]);
  });

  it("is a plain button that never submits the form", () => {
    render(<PasswordInput placeholder="Adgangskode" />);
    expect(screen.getByRole("button", { name: "Vis adgangskode" })).toHaveAttribute("type", "button");
  });

  it("is a password field again by the time its form is submitted", () => {
    let typeAtSubmit: string | null = null;
    const onSubmit = vi.fn((e: React.FormEvent<HTMLFormElement>) => {
      e.preventDefault();
      typeAtSubmit = e.currentTarget.querySelector("input")!.getAttribute("type");
    });
    render(
      <form onSubmit={onSubmit}>
        <PasswordInput placeholder="Adgangskode" defaultValue="hemmelig" />
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Vis adgangskode" }));
    fireEvent.submit(screen.getByPlaceholderText("Adgangskode").closest("form")!);
    expect(onSubmit).toHaveBeenCalled();
    expect(typeAtSubmit).toBe("password");
  });
});

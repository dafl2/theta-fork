import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Field } from "../Field";

describe("Field", () => {
  it("names its input by the visible label", () => {
    render(<Field label="E-mail">{(f) => <input {...f} />}</Field>);
    expect(screen.getByLabelText("E-mail")).toBeInTheDocument();
    expect(screen.getByText("E-mail").tagName).toBe("LABEL");
  });

  it("announces its error, ties it to the input and marks it invalid", () => {
    render(<Field label="E-mail" error="Adressen er i brug">{(f) => <input {...f} />}</Field>);
    const input = screen.getByLabelText("E-mail");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveAccessibleDescription("Adressen er i brug");
    expect(screen.getByRole("alert")).toHaveTextContent("Adressen er i brug");
  });

  it("is a plain valid field without an error", () => {
    render(<Field label="E-mail">{(f) => <input {...f} />}</Field>);
    const input = screen.getByLabelText("E-mail");
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

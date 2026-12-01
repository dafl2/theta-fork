import { describe, expect, it } from "vitest";
import { render, screen } from "@testing-library/react";
import { Button } from "../Button";

describe("Button asChild", () => {
  it("renders the child element, not a <button>", () => {
    render(
      <Button asChild>
        <a href="/somewhere">Gå videre</a>
      </Button>,
    );

    const link = screen.getByRole("link", { name: "Gå videre" });
    expect(link.tagName).toBe("A");
    // No `type` attribute leaks onto the anchor.
    expect(link).not.toHaveAttribute("type");
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("puts the variant classes on the child and lets its className win", () => {
    render(
      <Button asChild variant="destructive" size="lg" className="mt-4">
        <a href="/x" className="px-2">
          Slet
        </a>
      </Button>,
    );

    const link = screen.getByRole("link", { name: "Slet" });
    expect(link.className).toContain("bg-destructive");
    expect(link.className).toContain("mt-4");
    // cn() resolves the padding conflict in the caller's favour.
    expect(link.className).toContain("px-2");
    expect(link.className).not.toContain("px-6");
  });
});

describe("Button grows with its text (WCAG 1.4.12)", () => {
  it("has a minimum height, not a fixed one; a caller's taller minimum and its own alignment win", () => {
    render(
      <Button size="lg" className="min-h-12 text-left justify-start">
        Opret
      </Button>,
    );
    const button = screen.getByRole("button", { name: "Opret" });
    expect(button).toHaveClass("min-h-12", "text-left", "justify-start");
    expect(button).not.toHaveClass("min-h-11", "text-center", "justify-center", "h-11");
  });
});

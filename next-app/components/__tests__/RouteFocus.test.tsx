import { render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { RouteFocus } from "../RouteFocus";

let path = "/feed";
vi.mock("next/navigation", () => ({ usePathname: () => path }));

function Page({ heading = true, field = false }: { heading?: boolean; field?: boolean }) {
  return (
    <>
      {/* The menu outside main, where the pressed control stays. */}
      <button>Grupper</button>
      <div role="dialog">
        <button>I en skuffe</button>
      </div>
      <main id="indhold" tabIndex={-1}>
        {heading && <h1>Ny side</h1>}
        {field && <input aria-label="Søg" />}
        <button>På siden</button>
      </main>
      <RouteFocus />
    </>
  );
}

beforeEach(() => {
  path = "/feed";
  vi.spyOn(window, "requestAnimationFrame").mockImplementation((cb) => {
    cb(0);
    return 0;
  });
});
afterEach(() => vi.restoreAllMocks());

describe("RouteFocus (WCAG 2.4.3)", () => {
  it("leaves the focus alone on the first page", () => {
    render(<Page />);
    expect(document.activeElement).toBe(document.body);
  });

  it("moves focus from the pressed menu link to the new page's heading", () => {
    const { rerender } = render(<Page />);
    screen.getByRole("button", { name: "Grupper" }).focus();
    path = "/grupper";
    rerender(<Page />);
    expect(document.activeElement).toBe(screen.getByRole("heading", { name: "Ny side" }));
  });

  it("falls back to main when the page has no heading", () => {
    const { rerender } = render(<Page heading={false} />);
    path = "/grupper";
    rerender(<Page heading={false} />);
    expect(document.activeElement).toBe(screen.getByRole("main"));
  });

  it("keeps focus the new page placed itself, or that a dialog holds", () => {
    const { rerender } = render(<Page field />);
    screen.getByRole("textbox", { name: "Søg" }).focus();
    path = "/soeg";
    rerender(<Page field />);
    expect(document.activeElement).toBe(screen.getByRole("textbox", { name: "Søg" }));

    screen.getByRole("button", { name: "I en skuffe" }).focus();
    path = "/grupper";
    rerender(<Page field />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "I en skuffe" }));
  });

  it("does nothing when only the query changes", () => {
    const { rerender } = render(<Page />);
    screen.getByRole("button", { name: "Grupper" }).focus();
    rerender(<Page />);
    expect(document.activeElement).toBe(screen.getByRole("button", { name: "Grupper" }));
  });
});

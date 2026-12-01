import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { Dialog, DialogBody, DialogDescription, DialogHeader, DialogTitle } from "../Dialog";

describe("Dialog", () => {
  it("renders nothing when closed", () => {
    render(
      <Dialog open={false}>
        <DialogBody>content</DialogBody>
      </Dialog>,
    );
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("renders its children when open", () => {
    render(
      <Dialog open>
        <DialogBody>content</DialogBody>
      </Dialog>,
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    expect(screen.getByText("content")).toBeInTheDocument();
  });

  it("closes on backdrop click", () => {
    const onClose = vi.fn();
    const { container } = render(
      <Dialog open onClose={onClose}>
        <DialogBody>content</DialogBody>
      </Dialog>,
    );
    const backdrop = container.querySelector(".absolute.inset-0")!;
    fireEvent.click(backdrop);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape", () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose}>
        <DialogBody>content</DialogBody>
      </Dialog>,
    );
    // AND MARKS IT SPENT — the invariant every registered layer holds, so a
    // listener this one has no ordering relationship with cannot act on the
    // same keystroke. `fireEvent` returns false when something prevented it.
    const notPrevented = fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(notPrevented).toBe(false);
  });

  it("does not listen for Escape while closed", () => {
    const onClose = vi.fn();
    render(
      <Dialog open={false} onClose={onClose}>
        <DialogBody>content</DialogBody>
      </Dialog>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();
  });

  it("centers by default", () => {
    const { container } = render(
      <Dialog open>
        <DialogBody>content</DialogBody>
      </Dialog>,
    );
    expect(container.firstChild).toHaveClass("items-center");
  });

  it("pins to the top when align is 'top'", () => {
    const { container } = render(
      <Dialog open align="top">
        <DialogBody>content</DialogBody>
      </Dialog>,
    );
    expect(container.firstChild).toHaveClass("items-start", "pt-24");
  });

  // A screen reader reads the line under the title when the dialog opens.
  it("is described by its DialogDescription, and by nothing without one", () => {
    const { rerender } = render(
      <Dialog open>
        <DialogHeader>
          <DialogTitle>Titel</DialogTitle>
          <DialogDescription>Vælg en mappe.</DialogDescription>
        </DialogHeader>
      </Dialog>,
    );
    expect(screen.getByRole("dialog")).toHaveAccessibleDescription("Vælg en mappe.");

    rerender(
      <Dialog open>
        <DialogHeader>
          <DialogTitle>Titel</DialogTitle>
        </DialogHeader>
      </Dialog>,
    );
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-describedby");
  });
});

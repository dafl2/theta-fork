import { describe, it, expect, vi } from "vitest";
import { StrictMode, useEffect, useRef, useState } from "react";
import { render, screen, fireEvent } from "@testing-library/react";
import { Dialog, DialogBody, DialogHeader, DialogTitle } from "../Dialog";

/**
 * OSO-402 — THE KEYBOARD HALF OF "A MODAL IS OPEN"
 *
 * Measured before the fix, on the post composer: after clicking the trigger,
 * `document.activeElement` was still the element BEHIND the overlay, there
 * were zero `[role=dialog]` on the page, and Tab walked straight out into the
 * content the backdrop was covering. Those are properties of "a modal", so
 * they are answered in `Dialog` and asserted here rather than per composer.
 */
describe("Dialog — focus", () => {
  it("moves focus into the panel when it opens", () => {
    render(
      <Dialog open>
        <DialogBody>
          <button>Første</button>
          <button>Anden</button>
        </DialogBody>
      </Dialog>,
    );
    expect(document.activeElement).toBe(screen.getByText("Første"));
  });

  it("leaves focus alone when a child has already claimed it", () => {
    // A child's autofocus effect runs BEFORE the dialog's, and taking focus
    // back off it to hand it to the close button is the OSO-402 bug inverted.
    render(
      <Dialog open>
        <DialogBody>
          <button>Luk</button>
          <input autoFocus aria-label="skriv" />
        </DialogBody>
      </Dialog>,
    );
    expect(document.activeElement).toBe(screen.getByLabelText("skriv"));
  });

  it("keeps a child's focus through Strict Mode's double effect run", () => {
    // `next dev` mounts every effect twice. The composer's editor focuses
    // itself ONCE (a latch, like `RichTextInput`'s autoFocus), so when the
    // dialog's cleanup handed focus back to the trigger and the re-run moved
    // it to the first stop, the caret landed on "Luk" on every dev box.
    function LatchedAutofocus() {
      const ref = useRef<HTMLInputElement>(null);
      const done = useRef(false);
      useEffect(() => {
        if (done.current) return;
        done.current = true;
        ref.current?.focus();
      }, []);
      return <input ref={ref} aria-label="skriv" />;
    }
    // Opened from a trigger that HAS focus: that is where the cleanup sends it.
    function Composer() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Skriv opslag</button>
          {/* Mounted on open, as `PostComposer` does — Strict Mode double-runs
              effects on MOUNT, not on an update of an already-mounted dialog. */}
          {open && (
            <Dialog open>
              <DialogBody>
                <button>Luk</button>
                <LatchedAutofocus />
              </DialogBody>
            </Dialog>
          )}
        </>
      );
    }
    render(
      <StrictMode>
        <Composer />
      </StrictMode>,
    );
    const trigger = screen.getByText("Skriv opslag");
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByLabelText("skriv"));
  });

  it("wraps Tab from the last stop back to the first, and Shift+Tab the other way", () => {
    render(
      <Dialog open>
        <DialogBody>
          <button>Første</button>
          <button>Sidste</button>
        </DialogBody>
      </Dialog>,
    );
    const first = screen.getByText("Første");
    const last = screen.getByText("Sidste");

    last.focus();
    fireEvent.keyDown(document, { key: "Tab" });
    expect(document.activeElement).toBe(first);

    fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);
  });

  it("hands focus back to the trigger when it closes", () => {
    function Harness() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <button onClick={() => setOpen(true)}>Åbn</button>
          <Dialog open={open} onClose={() => setOpen(false)}>
            <DialogBody>
              <button onClick={() => setOpen(false)}>Luk</button>
            </DialogBody>
          </Dialog>
        </>
      );
    }
    render(<Harness />);
    const trigger = screen.getByText("Åbn");
    trigger.focus();
    fireEvent.click(trigger);
    expect(document.activeElement).toBe(screen.getByText("Luk"));

    fireEvent.click(screen.getByText("Luk"));
    expect(document.activeElement).toBe(trigger);
  });
});

describe("Dialog — the accessible name", () => {
  it("names itself with its DialogTitle", () => {
    render(
      <Dialog open>
        <DialogHeader>
          <DialogTitle>Opret opslag</DialogTitle>
        </DialogHeader>
      </Dialog>,
    );
    expect(screen.getByRole("dialog", { name: "Opret opslag" })).toBeInTheDocument();
  });

  it("falls back to `label` for a dialog that renders no title", () => {
    render(
      <Dialog open label="Om samtalen">
        <DialogBody>indhold</DialogBody>
      </Dialog>,
    );
    expect(screen.getByRole("dialog", { name: "Om samtalen" })).toBeInTheDocument();
  });

  /**
   * A NAME THAT POINTS AT NOTHING IS WORSE THAN NO NAME. `aria-labelledby` was
   * set to the panel's own generated id whenever `label` was absent, whether or
   * not a `DialogTitle` had rendered one — so a caller with neither hands a
   * screen reader a dangling reference. The id is registered by the title that
   * actually rendered, so there is nothing to dangle.
   */
  it("points at no title when it has none to point at", () => {
    render(
      <Dialog open>
        <DialogBody>bare noget prosa</DialogBody>
      </Dialog>,
    );
    expect(screen.getByRole("dialog")).not.toHaveAttribute("aria-labelledby");
  });

  /** And a title that brought its own id is the one the panel points at. */
  it("uses the id a DialogTitle was given", () => {
    render(
      <Dialog open>
        <DialogHeader>
          <DialogTitle id="min-titel">Slet gruppen</DialogTitle>
        </DialogHeader>
      </Dialog>,
    );
    expect(screen.getByRole("dialog", { name: "Slet gruppen" })).toHaveAttribute(
      "aria-labelledby",
      "min-titel",
    );
  });
});

describe("Dialog — stacking", () => {
  /**
   * The composer opens a "discard this?" confirmation on top of itself. One
   * Escape must close the confirmation and NOT the composer it was asking
   * about — otherwise the answer to "are you sure?" is "yes" by default.
   */
  it("ignores an Escape something inside has already answered", () => {
    const onClose = vi.fn();
    render(
      <Dialog open onClose={onClose}>
        <DialogBody>
          {/* Stands in for RichTextInput's mention dropdown, which consumes
              the Escape that dismisses it. */}
          <input
            aria-label="skriv"
            onKeyDown={(e) => {
              if (e.key === "Escape") e.preventDefault();
            }}
          />
        </DialogBody>
      </Dialog>,
    );
    fireEvent.keyDown(screen.getByLabelText("skriv"), { key: "Escape" });
    expect(onClose).not.toHaveBeenCalled();

    // …and still closes on an Escape nothing claimed.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  /**
   * NESTING IS THE TRAP MOUNT ORDER ALONE WALKS INTO. React flushes passive
   * effects child-first, so a `Dialog` rendered inside another one registers
   * FIRST — and "last registered wins" hands Escape to the dialog underneath,
   * closing the wrong one and leaving the one on top standing. Both stacking
   * sites in the app happen to render their confirmation as a sibling; writing
   * it the other way is not a bug the seventh caller should have to discover.
   */
  it("gives Escape to a dialog nested inside another, not to the one around it", () => {
    const closeOuter = vi.fn();
    const closeInner = vi.fn();
    render(
      <Dialog open onClose={closeOuter} label="ydre">
        <DialogBody>
          <button>ydre knap</button>
          <Dialog open onClose={closeInner} label="indre">
            <DialogBody>
              <button>indre knap</button>
            </DialogBody>
          </Dialog>
        </DialogBody>
      </Dialog>,
    );

    fireEvent.keyDown(screen.getByText("indre knap"), { key: "Escape" });
    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).not.toHaveBeenCalled();
  });

  it("gives Escape to the top-most dialog only", () => {
    const closeOuter = vi.fn();
    const closeInner = vi.fn();
    render(
      <>
        <Dialog open onClose={closeOuter}>
          <DialogBody>ydre</DialogBody>
        </Dialog>
        <Dialog open onClose={closeInner}>
          <DialogBody>indre</DialogBody>
        </Dialog>
      </>,
    );
    fireEvent.keyDown(document, { key: "Escape" });
    expect(closeInner).toHaveBeenCalledTimes(1);
    expect(closeOuter).not.toHaveBeenCalled();
  });
});

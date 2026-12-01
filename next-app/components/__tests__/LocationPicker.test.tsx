import { describe, it, expect, afterEach } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LocationPicker } from "../LocationPicker";

/**
 * DISMISSING THE RESULTS LIST IS ONE SURFACE, NOT TWO (OSO-434)
 *
 * The picker answers Escape through `useDismissable`, which marks the key
 * handled. It is drawn on `/profil/[id]`,
 * `/grupper/opret` and a group's settings page, any of which can have a docked
 * chat window behind it, and `ChatDock` closes its front window on any Escape
 * whose `defaultPrevented` is still false. One keystroke closed the suggestion
 * list AND the conversation.
 *
 * The listener below stands in for the dock's: registered before the picker
 * exists, on `document`, in the bubble phase — the exact position it reads the
 * flag from.
 */
const seen: boolean[] = [];
function watchAsTheDockWould() {
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") seen.push(e.defaultPrevented);
  };
  document.addEventListener("keydown", onKey);
  return () => document.removeEventListener("keydown", onKey);
}

let stopWatching: (() => void) | null = null;

afterEach(() => {
  stopWatching?.();
  stopWatching = null;
  seen.length = 0;
});

describe("LocationPicker", () => {
  it("marks the Escape that dismissed its results list as handled", () => {
    stopWatching = watchAsTheDockWould();
    render(<LocationPicker value={null} onChange={() => {}} />);

    const input = screen.getByRole("textbox");
    fireEvent.change(input, { target: { value: "aalborg" } });
    expect(screen.getAllByRole("listitem").length).toBeGreaterThan(0);

    fireEvent.keyDown(input, { key: "Escape" });

    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    expect(seen).toEqual([true]);
  });

  /**
   * With no list open the key was never the picker's, so it must reach whatever
   * is behind it untouched — otherwise the fix above would have swapped one
   * stolen Escape for another.
   */
  it("leaves an Escape alone when there is no list to dismiss", () => {
    stopWatching = watchAsTheDockWould();
    render(<LocationPicker value={null} onChange={() => {}} />);

    fireEvent.keyDown(screen.getByRole("textbox"), { key: "Escape" });

    expect(seen).toEqual([false]);
  });
});

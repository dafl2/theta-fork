import { describe, it, expect, afterEach } from "vitest";
import { render, cleanup } from "@testing-library/react";
import { useBodyScrollLock } from "../useBodyScrollLock";

/**
 * THE PAGE STAYS FROZEN WHILE ANYBODY STILL WANTS IT FROZEN
 *
 * `ImageLightbox` set `body.style.overflow` on mount and cleared it on
 * unmount, with nothing counting. It can be open inside itself — its sidebar
 * renders `CommentThread` → `CommentItem`, and a comment's own image opens a
 * SECOND lightbox — so closing the inner one released a lock the outer one
 * still needed, and the page scrolled behind a backdrop still covering it
 * (OSO-473).
 */

function Locker({ locked = true }: { locked?: boolean }) {
  useBodyScrollLock(locked);
  return null;
}

afterEach(() => {
  cleanup();
  document.documentElement.style.overflow = "";
});

describe("useBodyScrollLock", () => {
  it("freezes the page while mounted and lets it go on unmount", () => {
    const view = render(<Locker />);
    expect(document.documentElement.style.overflow).toBe("hidden");

    view.unmount();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("keeps the lock when an INNER surface closes under an outer one", () => {
    const outer = render(<Locker />);
    const inner = render(<Locker />);
    expect(document.documentElement.style.overflow).toBe("hidden");

    // This is the bug: the inner lightbox going away used to clear the lock
    // outright, and the page behind the outer backdrop started scrolling.
    inner.unmount();
    expect(document.documentElement.style.overflow).toBe("hidden");

    outer.unmount();
    expect(document.documentElement.style.overflow).toBe("");
  });

  it("restores the page's own inline value, not a blanket empty string", () => {
    document.documentElement.style.overflow = "clip";

    const view = render(<Locker />);
    expect(document.documentElement.style.overflow).toBe("hidden");

    view.unmount();
    expect(document.documentElement.style.overflow).toBe("clip");
  });

  it("does nothing while not locked, and takes the lock when it becomes so", () => {
    const view = render(<Locker locked={false} />);
    expect(document.documentElement.style.overflow).toBe("");

    view.rerender(<Locker locked />);
    expect(document.documentElement.style.overflow).toBe("hidden");

    view.rerender(<Locker locked={false} />);
    expect(document.documentElement.style.overflow).toBe("");
  });
});

import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import { useFillViewport } from "../MessengerLayout";

function Shell() {
  const ref = useFillViewport();
  return <div ref={ref} />;
}

describe("useFillViewport", () => {
  it("measures again when the site header hides (a conversation on a phone on its side)", () => {
    const callbacks: ResizeObserverCallback[] = [];
    const observed: Element[] = [];
    vi.stubGlobal(
      "ResizeObserver",
      class {
        constructor(cb: ResizeObserverCallback) {
          callbacks.push(cb);
        }
        observe(el: Element) {
          observed.push(el);
        }
        unobserve() {}
        disconnect() {}
      },
    );
    const header = document.createElement("header");
    document.body.prepend(header);
    let top = 56;
    const rect = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockImplementation(
      () => ({ top }) as DOMRect,
    );
    const { container } = render(<Shell />);
    const shell = container.firstChild as HTMLElement;
    const before = shell.style.height;

    expect(observed).toContain(header);
    top = 0; // the header went away and the shell moved up
    callbacks[0]([], {} as ResizeObserver);
    expect(shell.style.height).not.toBe(before);

    rect.mockRestore();
    header.remove();
    vi.unstubAllGlobals();
  });
});

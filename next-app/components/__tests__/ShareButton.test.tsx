import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, act } from "@testing-library/react";
import { ShareButton } from "../ShareButton";
import { currentNotice } from "@/lib/notice";

/**
 * ONE BUTTON, TWO WAYS OF SHARING — OSO-394
 *
 * The branch lives in the handler, not in the markup, so what is worth pinning
 * is which of the two ran and what the button says afterwards:
 *
 *  1. WITH a share sheet, the sheet gets `{title, url}` and NOTHING is copied
 *     — a button that also wrote to the clipboard would relabel itself
 *     "Link kopieret!" over a sheet the user is still looking at.
 *  2. WITHOUT one, the clipboard fallback is the whole feature, with the
 *     hook's own "Link kopieret!" / "Kunne ikke kopiere linket" wording.
 *  3. A DISMISSED SHEET IS NOT A FALLBACK. `navigator.share` rejects with
 *     `AbortError` when the user backs out, and copying at that point does the
 *     thing they just declined.
 */

function stubClipboard(writeText: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText === undefined ? undefined : { writeText },
    configurable: true,
  });
}

function stubShare(share: unknown) {
  Object.defineProperty(navigator, "share", { value: share, configurable: true });
}

afterEach(() => {
  stubClipboard(undefined);
  stubShare(undefined);
});

const PROPS = {
  label: "Del begivenhed",
  title: "Fællesspisning",
  path: "/begivenheder/8",
};

describe("ShareButton", () => {
  it("hands the OS share sheet the title and the absolute URL", async () => {
    const share = vi.fn().mockResolvedValue(undefined);
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubShare(share);
    stubClipboard(writeText);

    render(<ShareButton {...PROPS} />);
    fireEvent.click(screen.getByText("Del begivenhed"));

    await waitFor(() =>
      expect(share).toHaveBeenCalledWith({
        title: "Fællesspisning",
        // The origin is read at click time — a component rendered on the
        // server cannot have baked one into a prop.
        url: `${window.location.origin}/begivenheder/8`,
      }),
    );
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByText("Link kopieret!")).toBeNull();
  });

  it("falls back to the clipboard where there is no share sheet", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    render(<ShareButton {...PROPS} />);
    fireEvent.click(screen.getByText("Del begivenhed"));

    await waitFor(() => expect(screen.getByText("Link kopieret!")).toBeDefined());
    expect(writeText).toHaveBeenCalledWith(`${window.location.origin}/begivenheder/8`);
  });

  it("icon only: named by its label, and says the copy in a notice", async () => {
    stubClipboard(vi.fn().mockResolvedValue(undefined));

    render(<ShareButton {...PROPS} iconOnly />);
    const button = screen.getByRole("button", { name: "Del begivenhed" });
    expect(button.textContent).toBe("");
    fireEvent.click(button);

    await waitFor(() => expect(currentNotice()?.text).toBe("Link kopieret!"));
  });

  it("reports a refused clipboard write instead of claiming success", async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error("NotAllowedError")));

    render(<ShareButton {...PROPS} />);
    fireEvent.click(screen.getByText("Del begivenhed"));

    await waitFor(() =>
      expect(screen.getByText("Kunne ikke kopiere linket")).toBeDefined(),
    );
    expect(screen.queryByText("Link kopieret!")).toBeNull();
  });

  it("does nothing at all when the share sheet is dismissed", async () => {
    const abort = Object.assign(new Error("cancelled"), { name: "AbortError" });
    stubShare(vi.fn().mockRejectedValue(abort));
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    render(<ShareButton {...PROPS} />);
    fireEvent.click(screen.getByText("Del begivenhed"));

    await waitFor(() => expect(navigator.share).toHaveBeenCalled());
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.getByText("Del begivenhed")).toBeDefined();
  });

  /**
   * THE SAME DISMISSAL, THROWN AS SOMETHING THAT IS NOT AN `Error`.
   *
   * `navigator.share` rejects with a `DOMException`, which inherits from
   * `Error.prototype` on current engines but not on pre-14.1 WebKit, and an
   * in-app browser's wrapper may rethrow a plain object. An `instanceof Error`
   * guard says "not a dismissal" to all of those and copies the link anyway —
   * which is the one thing the handler exists to avoid.
   */
  it("treats a non-Error AbortError as a dismissal too", async () => {
    stubShare(vi.fn().mockRejectedValue({ name: "AbortError", message: "cancelled" }));
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    render(<ShareButton {...PROPS} />);
    fireEvent.click(screen.getByText("Del begivenhed"));

    // A macrotask, not `waitFor(share)`: the fallback this asserts against
    // runs in the microtasks right AFTER the rejection, so asserting the
    // moment `share` was called would pass with the bug still in.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(navigator.share).toHaveBeenCalled();
    expect(writeText).not.toHaveBeenCalled();
    expect(screen.queryByText("Link kopieret!")).toBeNull();
    expect(screen.getByText("Del begivenhed")).toBeDefined();
  });

  it("still copies when the share sheet refuses for any other reason", async () => {
    stubShare(vi.fn().mockRejectedValue(new Error("NotAllowedError")));
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);

    render(<ShareButton {...PROPS} />);
    fireEvent.click(screen.getByText("Del begivenhed"));

    await waitFor(() => expect(writeText).toHaveBeenCalled());
  });

  it("warns when the link is dead in a stranger's hands, and only then", () => {
    const { rerender } = render(<ShareButton {...PROPS} />);
    expect(screen.queryByText("Kun medlemmer af gruppen kan åbne linket.")).toBeNull();

    rerender(
      <ShareButton {...PROPS} caveat="Kun medlemmer af gruppen kan åbne linket." />,
    );
    expect(
      screen.getByText("Kun medlemmer af gruppen kan åbne linket."),
    ).toBeDefined();
  });
});

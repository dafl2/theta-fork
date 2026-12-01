import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { Emoji } from "../ui/Emoji";

/**
 * OSO-431 — a missing `url` is not the same as "standard emoji".
 *
 * This branched on `url` alone: set means custom, absent means unicode. But
 * `counts[].url` is nullable for a CUSTOM reaction too — every pre-cutover row
 * holds a raw storage path, which `backend/src/modules/media/relocate.ts`
 * deliberately publishes as `null` rather than putting an unsigned, tier-blind
 * address on the wire — so the absent arm was handed shortcodes like `brosten`
 * and asked a CDN for an image that cannot exist. The VALUE decides, not the
 * url's presence.
 *
 * The twemoji arm is gone entirely: a unicode emoji is the character, drawn by
 * the browser, so a chip matches the body it sits under.
 */
describe("Emoji", () => {
  const imgOf = (c: HTMLElement) => c.querySelector("img");

  it("renders a custom emoji's image when one is known", () => {
    const { container } = render(
      <Emoji emoji="brosten" url="/api/v1/media/9/full?exp=1&sig=abc" />,
    );
    expect(imgOf(container)?.getAttribute("src")).toBe("/api/v1/media/9/full?exp=1&sig=abc");
  });

  it("falls back to the shortcode when the url is missing", () => {
    const { container } = render(<Emoji emoji="brosten" url={null} />);
    expect(container.textContent).toBe(":brosten:");
    expect(imgOf(container)).toBeNull();
  });

  it("draws a unicode emoji as the character itself, with no image", () => {
    const { container } = render(<Emoji emoji="🎉" />);
    expect(container.textContent).toBe("🎉");
    // No CDN in the render path any more.
    expect(imgOf(container)).toBeNull();
  });

  it("treats a one-character value as an emoji, not a shortcode", () => {
    // The shortcode rule is the server's own (2-50 chars), so a single
    // character can never be one.
    const { container } = render(<Emoji emoji="👍" />);
    expect(container.textContent).toBe("👍");
  });

  /**
   * The arm that did not exist before: an expired signed url, a deleted upload
   * or a since-removed emoji each drew the browser's broken-image icon with
   * nothing to fall back to.
   */
  it("degrades to the shortcode when the image fails to load", () => {
    const { container } = render(<Emoji emoji="brosten" url="/api/v1/media/9/full?exp=1" />);
    const img = imgOf(container)!;
    expect(img).not.toBeNull();

    fireEvent.error(img);

    expect(imgOf(container)).toBeNull();
    expect(container.textContent).toBe(":brosten:");
  });

  // OSO-1627: in a picker's fixed square the fallback ran over its neighbours.
  it("keeps the shortcode fallback inside the box it sits in", () => {
    const { container } = render(<Emoji emoji="ood_logo_full_system" url="/x.png" size="xl" />);
    fireEvent.error(imgOf(container)!);
    expect(container.querySelector("span")?.className).toMatch(/\bmax-w-full\b.*\btruncate\b/);
  });

  it("tries again when a fresh url arrives after a failure", () => {
    // The flag used to be a boolean that never reset, so an instance whose
    // signed url had expired stayed on the shortcode after the refetch
    // delivered a working one.
    const { container, rerender } = render(
      <Emoji emoji="brosten" url="/api/v1/media/9/full?exp=1&sig=old" />,
    );
    fireEvent.error(imgOf(container)!);
    expect(imgOf(container)).toBeNull();

    rerender(<Emoji emoji="brosten" url="/api/v1/media/9/full?exp=2&sig=new" />);
    expect(imgOf(container)?.getAttribute("src")).toContain("sig=new");
  });

  it("carries no title of its own — the caller's tooltip is the one", () => {
    const { container } = render(<Emoji emoji="brosten" url="/x.png" />);
    expect(imgOf(container)?.hasAttribute("title")).toBe(false);
  });

  it("hides the glyph from assistive tech when the label is empty", () => {
    // For a row that already shows `:shortcode:` as text beside the glyph.
    const { container } = render(<Emoji emoji="🎉" label="" />);
    const span = container.querySelector("span")!;
    expect(span.getAttribute("aria-hidden")).toBe("true");
    expect(span.hasAttribute("role")).toBe(false);
  });

  it("gives a unicode emoji the same fixed box as an image", () => {
    const { container } = render(<Emoji emoji="🎉" size="md" />);
    const style = container.querySelector("span")?.getAttribute("style") ?? "";
    expect(style).toContain("width: 20px");
    expect(style).toContain("height: 20px");
  });

  it("names its size rather than taking a pixel count", () => {
    const { container } = render(<Emoji emoji="brosten" url="/x.png" size="xl" />);
    expect(imgOf(container)?.getAttribute("style")).toContain("28px");
  });

  // OSO-1293: a reaction is Noto's picture from our own origin, in the same box.
  it("draws a reaction as Noto's picture, named by the emoji", () => {
    const { container } = render(<Emoji emoji="❤️" size="md" noto />);
    const img = imgOf(container)!;
    expect(img.getAttribute("src")).toBe("/emoji/noto/2764.webp");
    expect(img.getAttribute("alt")).toBe("❤️");
    expect(img.getAttribute("style")).toContain("20px");
  });

  it("falls back to the glyph when there is no picture for it", () => {
    const { container } = render(<Emoji emoji="🫠" noto />);
    fireEvent.error(imgOf(container)!);
    expect(imgOf(container)).toBeNull();
    expect(container.querySelector("span")?.getAttribute("aria-label")).toBe("🫠");
  });

  it("falls back when the picture had already failed before it hydrated", () => {
    // React 19 does not replay an `error` that fired before hydration: the
    // element is complete with no pixels by the time React sees it.
    const complete = vi.spyOn(HTMLImageElement.prototype, "complete", "get").mockReturnValue(true);
    try {
      const { container } = render(<Emoji emoji="🫠" noto />);
      expect(imgOf(container)).toBeNull();
      expect(container.querySelector("span")?.getAttribute("aria-label")).toBe("🫠");
    } finally {
      complete.mockRestore();
    }
  });

  it("never asks for a face the font cannot draw", () => {
    const { container } = render(<Emoji emoji="⛓️‍💥" noto />);
    expect(imgOf(container)).toBeNull();
    expect(container.querySelector("span")?.getAttribute("aria-label")).toBe("⛓️‍💥");
  });

  it("keeps a custom emoji's own picture when drawn as a reaction", () => {
    const { container } = render(<Emoji emoji="brosten" url="/x.png" noto />);
    expect(imgOf(container)?.getAttribute("src")).toBe("/x.png");
    const { container: pending } = render(<Emoji emoji="brosten" url={null} noto />);
    expect(pending.textContent).toBe(":brosten:");
  });
});

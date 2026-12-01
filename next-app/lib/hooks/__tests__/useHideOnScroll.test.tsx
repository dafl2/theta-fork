import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { useHideOnScroll } from "../useHideOnScroll";

/**
 * THE HEADER SLIDES AWAY ON SCROLL — inside the native app (OSO-747), where the
 * Expo shell marks the page with `data-native-shell`, and in a phone's
 * browser: fully shown or fully hidden. On a computer's browser it never moves.
 */

function scrollTo(y: number) {
  act(() => {
    Object.defineProperty(window, "scrollY", { value: y, configurable: true });
    window.dispatchEvent(new Event("scroll"));
  });
}

function mount(opts: { pinned?: boolean; resetKey?: string } = {}) {
  return renderHook(
    ({ pinned, resetKey }) => useHideOnScroll(56, { pinned, resetKey }),
    { initialProps: { pinned: opts.pinned ?? false, resetKey: opts.resetKey ?? "/feed" } },
  );
}

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute("data-native-shell");
  scrollTo(0);
});

/** The browser's width, as `(min-width: 64rem)` answers it. */
function screenIsWide(wide: boolean) {
  window.matchMedia = ((query: string) => ({
    matches: wide && query.includes("min-width"),
    addEventListener: () => {},
    removeEventListener: () => {},
  })) as unknown as typeof window.matchMedia;
}

describe("useHideOnScroll", () => {
  afterEach(() => {
    delete (window as { matchMedia?: unknown }).matchMedia;
  });

  it("never hides on a computer's browser", () => {
    screenIsWide(true);
    const { result } = mount();
    scrollTo(400);
    expect(result.current).toBe(false);
  });

  /**
   * In a phone's browser: with the address bar, exactly — the window growing
   * as the bar goes, shrinking as it comes back — and not by scrolling alone.
   */
  describe("in a phone's browser", () => {
    function barMoves(innerHeight: number) {
      act(() => {
        Object.defineProperty(window, "innerHeight", { value: innerHeight, configurable: true });
        window.dispatchEvent(new Event("resize"));
      });
    }
    beforeEach(() => {
      screenIsWide(false);
      Object.defineProperty(window, "innerHeight", { value: 700, configurable: true });
    });

    it("does not hide on scrolling alone, while the bar stays", () => {
      const { result } = mount();
      scrollTo(100);
      scrollTo(300);
      expect(result.current).toBe(false);
    });

    it("hides as the bar goes, and shows as it comes back", () => {
      const { result } = mount();
      scrollTo(300);
      barMoves(756);
      expect(result.current).toBe(true);
      scrollTo(400);
      expect(result.current).toBe(true);
      barMoves(700);
      expect(result.current).toBe(false);
    });

    it("ignores the keyboard (a far bigger change) and is shown at the top", () => {
      const { result } = mount();
      scrollTo(300);
      barMoves(400);
      barMoves(700);
      expect(result.current).toBe(false);
      barMoves(756);
      expect(result.current).toBe(true);
      scrollTo(20);
      expect(result.current).toBe(false);
    });
  });

  describe("inside the app", () => {
    beforeEach(() => document.documentElement.setAttribute("data-native-shell", "1"));

    it("hides on scroll down and shows again on a short scroll up", () => {
      const { result } = mount();
      scrollTo(100);
      scrollTo(900);
      expect(result.current).toBe(true);

      // Up by more than the jitter margin from the DEEPEST point, not from
      // where it flipped — the bug a naive anchor has.
      scrollTo(880);
      expect(result.current).toBe(false);
    });

    it("ignores jitter smaller than the flip distance", () => {
      const { result } = mount();
      scrollTo(200);
      scrollTo(300);
      expect(result.current).toBe(true);
      scrollTo(295);
      expect(result.current).toBe(true);
    });

    it("adds up slow scrolling", () => {
      const { result } = mount();
      scrollTo(300);
      scrollTo(280); // shown again, anchored at 280
      for (let y = 282; y <= 286; y += 2) scrollTo(y);
      expect(result.current).toBe(false);
      for (let y = 288; y <= 292; y += 2) scrollTo(y);
      expect(result.current).toBe(true);
    });

    it("always shows within the header's own height of the top", () => {
      const { result } = mount();
      scrollTo(300);
      expect(result.current).toBe(true);
      scrollTo(40);
      expect(result.current).toBe(false);
    });

    it("stays shown while pinned by an open menu", () => {
      const { result, rerender } = mount();
      scrollTo(100);
      scrollTo(500);
      expect(result.current).toBe(true);
      rerender({ pinned: true, resetKey: "/feed" });
      expect(result.current).toBe(false);
    });

    it("shows again on navigation", () => {
      const { result, rerender } = mount();
      scrollTo(100);
      scrollTo(500);
      expect(result.current).toBe(true);
      rerender({ pinned: false, resetKey: "/grupper" });
      expect(result.current).toBe(false);
    });
  });
});


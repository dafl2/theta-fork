import { describe, it, expect, beforeEach, vi } from "vitest";
import { render } from "@testing-library/react";
import { RouteHistory } from "@/components/RouteHistory";
import { __resetRouteHistory, keepScrollOnArrival, routeBefore } from "@/lib/routeHistory";
import { __resetScrollMemory, holdScrollMemory } from "@/lib/scrollMemory";

/**
 * The store is tested on its own in `lib/__tests__/routeHistory.test.ts`; what
 * is left to prove here is the WIRING, which is the half that has no other
 * reader: that a route change is recorded at all, and that a `popstate` is
 * noticed before the route change it causes lands. Both are silent when broken
 * — the back chip simply stops stepping back, or starts stepping back when it
 * must not (OSO-630).
 */
const FEED = "/grupper/ddf";
const POST = "/grupper/ddf/opslag/7";

let pathname = FEED;
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));

function navigate(path: string) {
  pathname = path;
  window.history.replaceState({}, "", path);
}

describe("RouteHistory", () => {
  beforeEach(() => {
    __resetRouteHistory();
    __resetScrollMemory();
    navigate(FEED);
  });

  it("records each route, so the next page can ask what is behind it", () => {
    const { rerender } = render(<RouteHistory />);
    navigate(POST);
    rerender(<RouteHistory />);

    expect(routeBefore(POST)).toBe(FEED);
  });

  it("notices a browser back before the route it lands on is recorded", () => {
    const { rerender } = render(<RouteHistory />);
    navigate(POST);
    rerender(<RouteHistory />);

    navigate(FEED);
    window.dispatchEvent(new PopStateEvent("popstate"));
    rerender(<RouteHistory />);

    expect(routeBefore(FEED)).toBeNull();
  });

  it("stops listening when it unmounts", () => {
    const { unmount } = render(<RouteHistory />);
    unmount();

    navigate(POST);
    window.dispatchEvent(new PopStateEvent("popstate"));

    // Nothing recorded the pop, so the store still answers from what it has.
    expect(routeBefore(POST)).toBe(FEED);
  });

  describe("scroll on navigation", () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    beforeEach(() => scrollTo.mockClear());

    it("opens a page reached by a link at the top", () => {
      const { rerender } = render(<RouteHistory />);
      navigate(POST);
      rerender(<RouteHistory />);

      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    });

    it("leaves the page where it is for a tab, that one arrival only", () => {
      const { rerender } = render(<RouteHistory />);
      keepScrollOnArrival(POST);
      navigate(POST);
      rerender(<RouteHistory />);
      expect(scrollTo).not.toHaveBeenCalled();

      navigate(FEED);
      rerender(<RouteHistory />);
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    });

    it("leaves a #kommentar-N link where it lands", () => {
      const { rerender } = render(<RouteHistory />);
      navigate(`${POST}#kommentar-9`);
      rerender(<RouteHistory />);

      expect(scrollTo).not.toHaveBeenCalled();
    });

    it("steps back to the top of a page the reader left at the top", () => {
      // Review round 1: the page stepped back FROM was 2000px down, and with
      // nothing to restore the feed kept that offset.
      const { rerender } = render(<RouteHistory />);
      navigate(POST);
      rerender(<RouteHistory />);
      Object.defineProperty(window, "scrollY", { value: 2000, configurable: true });
      window.dispatchEvent(new Event("scroll"));

      navigate(FEED);
      window.dispatchEvent(new PopStateEvent("popstate"));
      scrollTo.mockClear();
      rerender(<RouteHistory />);

      expect(scrollTo).toHaveBeenLastCalledWith(0, 0);
      Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
    });

    it("treats the link after a back that kept the path as a link", () => {
      // A back to a #… on the same post fires popstate with no route change;
      // the next link must still open at the top, not be restored as a pop.
      const { rerender } = render(<RouteHistory />);
      navigate(POST);
      rerender(<RouteHistory />);
      window.dispatchEvent(new PopStateEvent("popstate"));

      navigate("/grupper/ddf/opslag/8");
      scrollTo.mockClear();
      rerender(<RouteHistory />);

      expect(scrollTo).toHaveBeenCalledWith(0, 0);
      expect(routeBefore("/grupper/ddf/opslag/8")).toBe(POST);
    });

    it("scrolls smoothly to the top when a link to the current page is clicked", () => {
      render(<RouteHistory />);
      const link = document.createElement("a");
      link.href = FEED;
      document.body.appendChild(link);

      link.click();

      expect(scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
      link.remove();
    });

    it("leaves a bare href=\"#\" alone — a button drawn as a link, a map's + / −", () => {
      render(<RouteHistory />);
      const link = document.createElement("a");
      link.setAttribute("href", "#");
      link.addEventListener("click", (e) => e.preventDefault());
      document.body.appendChild(link);

      link.click();

      expect(scrollTo).not.toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
      link.remove();
    });

    /**
     * OSO-646/OSO-1239: the browser's own scroll memory is off, so a step
     * back to a feed or to Udforsk grupper landed at the top. Where the
     * reader was is noted on every scroll and put back on the step back, once
     * the page has grown to hold it (a feed shows its loader first).
     */
    it("puts the reader back where they were on a page they step back to", () => {
      vi.useFakeTimers();
      const scrolledTo = (y: number) => {
        Object.defineProperty(window, "scrollY", { value: y, configurable: true });
        window.dispatchEvent(new Event("scroll"));
      };
      const tall = (px: number) =>
        Object.defineProperty(document.documentElement, "scrollHeight", { value: px, configurable: true });
      try {
        const { rerender } = render(<RouteHistory />);
        scrolledTo(1500);
        navigate(POST);
        rerender(<RouteHistory />);
        scrolledTo(0);

        navigate(FEED);
        window.dispatchEvent(new PopStateEvent("popstate"));
        // The feed lands short (its loader), and the browser clamps: not where the reader was.
        tall(window.innerHeight + 200);
        scrolledTo(200);
        scrollTo.mockClear();
        rerender(<RouteHistory />);
        expect(scrollTo).toHaveBeenLastCalledWith(0, 200);

        // The posts arrive: the reader is put back.
        tall(10000);
        vi.advanceTimersByTime(50);
        expect(scrollTo).toHaveBeenLastCalledWith(0, 1500);

        // And it stops once there.
        scrollTo.mockClear();
        vi.advanceTimersByTime(500);
        expect(scrollTo).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
        tall(0);
        Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
      }
    });

    it("does not note the clamp while a link's page is on its way (the page waits hidden)", () => {
      vi.useFakeTimers();
      const scrolledTo = (y: number) => {
        Object.defineProperty(window, "scrollY", { value: y, configurable: true });
        window.dispatchEvent(new Event("scroll"));
      };
      try {
        const { rerender } = render(<RouteHistory />);
        scrolledTo(1500);
        // A link is taken: the feed hides behind a short placeholder and the browser clamps.
        holdScrollMemory();
        scrolledTo(40);
        navigate(POST);
        rerender(<RouteHistory />);

        navigate(FEED);
        window.dispatchEvent(new PopStateEvent("popstate"));
        Object.defineProperty(document.documentElement, "scrollHeight", { value: 10000, configurable: true });
        scrollTo.mockClear();
        rerender(<RouteHistory />);
        expect(scrollTo).toHaveBeenLastCalledWith(0, 1500);
      } finally {
        vi.useRealTimers();
        Object.defineProperty(document.documentElement, "scrollHeight", { value: 0, configurable: true });
        Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
      }
    });

    it("stops putting the reader back the moment they scroll themselves", () => {
      vi.useFakeTimers();
      try {
        const { rerender } = render(<RouteHistory />);
        Object.defineProperty(window, "scrollY", { value: 1500, configurable: true });
        window.dispatchEvent(new Event("scroll"));
        navigate(POST);
        rerender(<RouteHistory />);

        navigate(FEED);
        window.dispatchEvent(new PopStateEvent("popstate"));
        rerender(<RouteHistory />);
        window.dispatchEvent(new Event("wheel"));
        scrollTo.mockClear();
        Object.defineProperty(document.documentElement, "scrollHeight", { value: 10000, configurable: true });
        vi.advanceTimersByTime(100);

        expect(scrollTo).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
        Object.defineProperty(document.documentElement, "scrollHeight", { value: 0, configurable: true });
        Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
      }
    });

    it("stops when a scroll ends somewhere it did not put the page (a scrollbar drag)", () => {
      vi.useFakeTimers();
      try {
        const { rerender } = render(<RouteHistory />);
        Object.defineProperty(window, "scrollY", { value: 1500, configurable: true });
        window.dispatchEvent(new Event("scroll"));
        navigate(POST);
        rerender(<RouteHistory />);

        navigate(FEED);
        window.dispatchEvent(new PopStateEvent("popstate"));
        rerender(<RouteHistory />);
        // Its own placement ending is not the reader's.
        Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
        window.dispatchEvent(new Event("scrollend"));
        scrollTo.mockClear();
        vi.advanceTimersByTime(50);
        expect(scrollTo).toHaveBeenCalled();

        Object.defineProperty(window, "scrollY", { value: 800, configurable: true });
        window.dispatchEvent(new Event("scrollend"));
        scrollTo.mockClear();
        Object.defineProperty(document.documentElement, "scrollHeight", { value: 10000, configurable: true });
        vi.advanceTimersByTime(100);

        expect(scrollTo).not.toHaveBeenCalled();
      } finally {
        vi.useRealTimers();
        Object.defineProperty(document.documentElement, "scrollHeight", { value: 0, configurable: true });
        Object.defineProperty(window, "scrollY", { value: 0, configurable: true });
      }
    });

    it("leaves a link to another page to the navigation", () => {
      render(<RouteHistory />);
      const link = document.createElement("a");
      link.href = POST;
      link.addEventListener("click", (e) => e.preventDefault());
      document.body.appendChild(link);

      link.click();

      expect(scrollTo).not.toHaveBeenCalledWith({ top: 0, behavior: "smooth" });
      link.remove();
    });
  });
});

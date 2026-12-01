import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { useThreadFocus } from "../useThreadFocus";
import { enterThread, __resetThreadFocus } from "@/lib/threadFocus";


/**
 * The polling policy, stated as tests: one live thread per tab, held for three
 * minutes past the last thing the reader did in it. See `lib/threadFocus.ts`
 * for why each of those is the rule.
 */

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState({}, "", "/");
  __resetThreadFocus();
});

afterEach(() => {
  vi.useRealTimers();
});

const THREE_MINUTES = 3 * 60 * 1000;

describe("useThreadFocus", () => {
  it("holds a thread live from the interaction, not from being on screen", () => {
    const { result } = renderHook(() => useThreadFocus(101));

    // Rendered, visible, and not live: scrolling past a stranger's post is not
    // being in the conversation.
    expect(result.current.live).toBe(false);

    act(() => enterThread(101));
    expect(result.current.live).toBe(true);
  });

  it("lets go three minutes after the last thing the reader did", () => {
    const { result } = renderHook(() => useThreadFocus(101));

    act(() => enterThread(101));
    act(() => vi.advanceTimersByTime(THREE_MINUTES - 1));
    expect(result.current.live).toBe(true);

    act(() => vi.advanceTimersByTime(1));
    expect(result.current.live).toBe(false);
  });

  it("restarts the window on every interaction, so composing outlasts it", () => {
    const { result } = renderHook(() => useThreadFocus(101));

    act(() => enterThread(101));
    act(() => vi.advanceTimersByTime(THREE_MINUTES - 1000));
    // A keystroke in the composer counts, and the window starts over.
    act(() => enterThread(101));
    act(() => vi.advanceTimersByTime(THREE_MINUTES - 1000));

    expect(result.current.live).toBe(true);
  });

  it("does not follow the reader to another page", () => {
    const { result, rerender } = renderHook(() => useThreadFocus(101));

    act(() => enterThread(101));
    expect(result.current.live).toBe(true);

    // The same card can appear on another page well inside the three minutes.
    // An intent expressed on a page the reader has left is not an intent to be
    // in this conversation now.
    window.history.replaceState({}, "", "/grupper/x");
    rerender();
    expect(result.current.live).toBe(false);
  });

  it("keeps one thread live per tab — the most recent one wins", () => {
    const first = renderHook(() => useThreadFocus(101));
    const second = renderHook(() => useThreadFocus(202));

    act(() => enterThread(101));
    expect(first.result.current.live).toBe(true);
    expect(second.result.current.live).toBe(false);

    // Replying in another card moves the focus rather than adding to it: the
    // tab stays at one request a second however long the feed is.
    act(() => enterThread(202));
    expect(first.result.current.live).toBe(false);
    expect(second.result.current.live).toBe(true);
  });
});

/**
 * The DWELL observer (OSO-622): a second observer with different semantics —
 * "the card actually sat in the viewport for a second", which is what lets a
 * home-feed card mark its thread as seen. jsdom has no IntersectionObserver
 * (the hook's guard makes that a silent no-op), so these cases install a
 * capturing fake and drive the entries by hand.
 */
describe("the dwell observer", () => {
  const DWELL_MS = 1000;

  class FakeIntersectionObserver {
    static instances: FakeIntersectionObserver[] = [];
    callback: IntersectionObserverCallback;
    root = null;
    rootMargin = "";
    thresholds = [];
    constructor(callback: IntersectionObserverCallback) {
      this.callback = callback;
      FakeIntersectionObserver.instances.push(this);
    }
    observe() {}
    unobserve() {}
    disconnect() {}
    takeRecords() {
      return [];
    }
    report(isIntersecting: boolean) {
      act(() =>
        this.callback(
          [{ isIntersecting } as IntersectionObserverEntry],
          this as unknown as IntersectionObserver,
        ),
      );
    }
  }

  beforeEach(() => {
    FakeIntersectionObserver.instances = [];
    vi.stubGlobal("IntersectionObserver", FakeIntersectionObserver);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  function mountCard(onDwell?: () => void) {
    const hook = renderHook(() => useThreadFocus(7, onDwell ? { onDwell } : {}));
    act(() => hook.result.current.cardRef(document.createElement("div")));
    return hook;
  }

  it("creates no observer at all without onDwell", () => {
    mountCard();
    // The focused observer is not created either — nothing here is live — so
    // a card that never opted into dwell marking costs zero observers.
    expect(FakeIntersectionObserver.instances).toHaveLength(0);
  });

  it("fires after a full second in view, not before", () => {
    const onDwell = vi.fn();
    mountCard(onDwell);
    const observer = FakeIntersectionObserver.instances[0]!;

    observer.report(true);
    act(() => vi.advanceTimersByTime(DWELL_MS - 1));
    expect(onDwell).not.toHaveBeenCalled();

    act(() => vi.advanceTimersByTime(1));
    expect(onDwell).toHaveBeenCalledTimes(1);
  });

  it("cancels when the card leaves before the second is up", () => {
    const onDwell = vi.fn();
    mountCard(onDwell);
    const observer = FakeIntersectionObserver.instances[0]!;

    // Flung past on the way down: in view, but not for long enough.
    observer.report(true);
    act(() => vi.advanceTimersByTime(DWELL_MS - 1));
    observer.report(false);
    act(() => vi.advanceTimersByTime(DWELL_MS * 2));
    expect(onDwell).not.toHaveBeenCalled();

    // Scrolled back and settled: the clock starts over, and firing again on a
    // later pass is fine — the dedupe lives in usePostReads' ledger.
    observer.report(true);
    act(() => vi.advanceTimersByTime(DWELL_MS));
    expect(onDwell).toHaveBeenCalledTimes(1);
  });
});

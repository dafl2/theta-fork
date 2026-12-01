import { describe, it, expect, vi, afterEach } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useCopyToClipboard } from "../useCopyToClipboard";
import { NOTICE_MS } from "@/lib/notice";

/**
 * THE DEFECT THIS HOOK EXISTS TO FIX IS THE TIMER, NOT THE DUPLICATION
 *
 * Four call sites hand-rolled `useState` + `setTimeout(…, 2000)`, and none of
 * them cleared the timer on unmount — so a menu that closed, or a page
 * navigated away from, inside the two-second window left a pending setter
 * pointing at a component that no longer exists.
 *
 * The clipboard itself is stubbed the way `lib/__tests__/clipboard.test.ts`
 * does it, so what is exercised here is the state machine and nothing else.
 */
function stubClipboard(writeText: unknown) {
  Object.defineProperty(navigator, "clipboard", {
    value: writeText === undefined ? undefined : { writeText },
    configurable: true,
  });
}

afterEach(() => {
  stubClipboard(undefined);
  vi.useRealTimers();
});

describe("useCopyToClipboard", () => {
  it("goes idle -> copied -> idle, and hands back the text that was written", async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    stubClipboard(writeText);
    vi.useFakeTimers({ shouldAdvanceTime: true });

    const { result } = renderHook(() => useCopyToClipboard());
    expect(result.current.status).toBe("idle");

    await act(async () => {
      await result.current.copy("https://theta.dk/grupper/x");
    });

    expect(writeText).toHaveBeenCalledWith("https://theta.dk/grupper/x");
    expect(result.current.status).toBe("copied");

    act(() => {
      vi.advanceTimersByTime(NOTICE_MS);
    });
    expect(result.current.status).toBe("idle");
  });

  /**
   * A denied permission, a blocking extension or a document that lost focus
   * all reject. A button that quietly returns to "Kopiér" claims nothing
   * happened when something did — see `lib/clipboard.ts`.
   */
  it("reports a refused write as failed, not as idle", async () => {
    stubClipboard(vi.fn().mockRejectedValue(new Error("denied")));

    const { result } = renderHook(() => useCopyToClipboard());

    let returned: boolean | undefined;
    await act(async () => {
      returned = await result.current.copy("https://theta.dk/x");
    });

    expect(returned).toBe(false);
    expect(result.current.status).toBe("failed");
  });

  it("relabels only the row that was clicked", async () => {
    stubClipboard(vi.fn().mockResolvedValue(undefined));

    const { result } = renderHook(() => useCopyToClipboard());

    await act(async () => {
      await result.current.copy("https://theta.dk/i/7", 7);
    });

    expect(result.current.statusOf(7)).toBe("copied");
    expect(result.current.statusOf(8)).toBe("idle");
    // …and the keyless reading is not the keyed one, or a list would light up
    // a single button that shares the hook.
    expect(result.current.status).toBe("idle");
  });

  it("moves the label when a second row is copied", async () => {
    stubClipboard(vi.fn().mockResolvedValue(undefined));

    const { result } = renderHook(() => useCopyToClipboard());

    await act(async () => {
      await result.current.copy("https://theta.dk/i/7", 7);
    });
    await act(async () => {
      await result.current.copy("https://theta.dk/i/8", 8);
    });

    expect(result.current.statusOf(7)).toBe("idle");
    expect(result.current.statusOf(8)).toBe("copied");
  });

  /**
   * …AND THE ROW IT MOVED FROM TAKES ITS TIMER WITH IT. There is one piece of
   * state, so the previous row's pending reset would blank the NEW row's
   * label: copy one row, copy another 100 ms before the first resets, and "Kopieret!" vanishes
   * after 100 ms instead of the full notice time. That is what the `clearTimeout`
   * inside `copy` is for, and running on real timers is why the case above
   * cannot see it.
   */
  it("does not let an earlier row's timer clear a later row's label", async () => {
    stubClipboard(vi.fn().mockResolvedValue(undefined));
    vi.useFakeTimers({ shouldAdvanceTime: true });

    const { result } = renderHook(() => useCopyToClipboard());

    await act(async () => {
      await result.current.copy("https://theta.dk/i/7", 7);
    });
    act(() => {
      vi.advanceTimersByTime(NOTICE_MS - 100);
    });
    await act(async () => {
      await result.current.copy("https://theta.dk/i/8", 8);
    });

    // Row 7's reset was due at NOTICE_MS — 100 ms from here.
    act(() => {
      vi.advanceTimersByTime(200);
    });
    expect(result.current.statusOf(8)).toBe("copied");

    // …and row 8's own time still closes on time.
    act(() => {
      vi.advanceTimersByTime(NOTICE_MS - 100);
    });
    expect(result.current.statusOf(8)).toBe("idle");
  });

  /**
   * THE BUG. Unmounting inside the reset window must not leave a live timer
   * holding a setter for a component that is gone.
   */
  it("clears its reset timer on unmount", async () => {
    stubClipboard(vi.fn().mockResolvedValue(undefined));
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const clearTimeoutSpy = vi.spyOn(globalThis, "clearTimeout");

    const { result, unmount } = renderHook(() => useCopyToClipboard());
    await act(async () => {
      await result.current.copy("https://theta.dk/x");
    });
    expect(result.current.status).toBe("copied");

    unmount();
    expect(clearTimeoutSpy).toHaveBeenCalled();

    // Nothing fires into the dead component when the window would have closed.
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => errors.push(a));
    act(() => {
      vi.advanceTimersByTime(NOTICE_MS + 1000);
    });
    expect(errors).toEqual([]);
    spy.mockRestore();
    clearTimeoutSpy.mockRestore();
  });

  /**
   * THE SAME WINDOW, ONE `await` EARLIER. `writeText` is asynchronous, so the
   * component can be gone before the write even settles — and the effect
   * cleanup has then ALREADY RUN, so a reset scheduled at that point is a
   * timer nothing will ever clear.
   *
   * That is what is asserted, rather than the absence of a React warning:
   * React 18 does not warn about setState after unmount at all, so a
   * `console.error`-is-empty assertion passes whether the guard is there or
   * not.
   */
  it("schedules no reset when the write lands after unmount", async () => {
    let settle: () => void = () => {};
    stubClipboard(
      vi.fn(() => new Promise<void>((resolve) => {
        settle = resolve;
      })),
    );

    const { result, unmount } = renderHook(() => useCopyToClipboard());
    const pending = result.current.copy("https://theta.dk/x");

    unmount();
    const setTimeoutSpy = vi.spyOn(globalThis, "setTimeout");
    settle();
    await expect(pending).resolves.toBe(true);

    // Matched on the delay: the surrounding machinery schedules timers of its
    // own, and the one that must not exist is the hook's own reset.
    const scheduledResets = setTimeoutSpy.mock.calls.filter(([, ms]) => ms === NOTICE_MS);
    expect(scheduledResets).toEqual([]);
    setTimeoutSpy.mockRestore();
  });
});

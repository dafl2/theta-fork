import { describe, it, expect, beforeEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useThreadParam } from "../useThreadParam";

const router = { push: vi.fn(), replace: vi.fn(), back: vi.fn() };
let search = "";
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => "/gruppe-kanal/haven",
  useSearchParams: () => new URLSearchParams(search),
}));

beforeEach(() => {
  vi.clearAllMocks();
  search = "";
});

describe("useThreadParam", () => {
  it("reads the open thread from ?traad= and ignores what is not a post id", () => {
    search = "traad=42";
    expect(renderHook(() => useThreadParam()).result.current.threadId).toBe(42);
    for (const bad of ["traad=0", "traad=abc", "traad=4.2", ""]) {
      search = bad;
      expect(renderHook(() => useThreadParam()).result.current.threadId).toBeNull();
    }
  });

  it("pushes one history entry on opening, so Back closes the thread", () => {
    const { result } = renderHook(() => useThreadParam());
    act(() => result.current.openThread(7));
    expect(router.push).toHaveBeenCalledWith("/gruppe-kanal/haven?traad=7", { scroll: false });
  });

  it("replaces the entry when switching threads, so Back does not walk through them", () => {
    search = "traad=7";
    const { result } = renderHook(() => useThreadParam());
    act(() => result.current.openThread(8));
    expect(router.replace).toHaveBeenCalledWith("/gruppe-kanal/haven?traad=8", { scroll: false });
    expect(router.push).not.toHaveBeenCalled();
  });

  it("closes a thread it opened by stepping back over its entry", () => {
    const { result, rerender } = renderHook(() => useThreadParam());
    act(() => result.current.openThread(7));
    search = "traad=7";
    rerender();
    act(() => result.current.closeThread());
    expect(router.back).toHaveBeenCalledTimes(1);
    expect(router.replace).not.toHaveBeenCalled();
  });

  it("closes a linked thread in place — stepping back would leave the page", () => {
    search = "traad=7";
    const { result } = renderHook(() => useThreadParam());
    act(() => result.current.closeThread());
    expect(router.back).not.toHaveBeenCalled();
    expect(router.replace).toHaveBeenCalledWith("/gruppe-kanal/haven", { scroll: false });
  });

  it("gives focus back to what opened the thread once it closes", () => {
    const opener = document.body.appendChild(document.createElement("button"));
    opener.focus();
    const { result, rerender } = renderHook(() => useThreadParam());
    act(() => result.current.openThread(7));
    search = "traad=7";
    rerender();
    // The panel takes focus and then unmounts with it: focus falls to <body>.
    opener.blur();
    search = "";
    rerender();
    expect(document.activeElement).toBe(opener);
    opener.remove();
  });

  it("leaves focus alone if it went somewhere else while the thread was open", () => {
    const opener = document.body.appendChild(document.createElement("button"));
    const elsewhere = document.body.appendChild(document.createElement("input"));
    opener.focus();
    const { result, rerender } = renderHook(() => useThreadParam());
    act(() => result.current.openThread(7));
    search = "traad=7";
    rerender();
    elsewhere.focus();
    search = "";
    rerender();
    expect(document.activeElement).toBe(elsewhere);
    opener.remove();
    elsewhere.remove();
  });
});

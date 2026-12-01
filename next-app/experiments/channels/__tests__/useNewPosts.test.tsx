import { describe, it, expect, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import type { PostCard } from "@theta/api-client";
import { useNewPosts } from "../useNewPosts";

const ME = 1;
const post = (id: number, createdAt: string, authorId = 2) =>
  ({ id, createdAt, author: { id: authorId } }) as unknown as PostCard;

const old = [post(2, "2026-09-28T10:00:00Z"), post(1, "2026-09-28T09:00:00Z")];

/** The stream's scroll box: `column-reverse`, so scrolled up is a negative scrollTop. */
function mount(initial: PostCard[]) {
  const box = document.createElement("div");
  box.scrollTo = vi.fn() as unknown as typeof box.scrollTo;
  const hook = renderHook(({ posts }) => useNewPosts(posts, ME), { initialProps: { posts: initial } });
  act(() => hook.result.current.setBox(box));
  const scrollTo = (top: number) =>
    act(() => {
      box.scrollTop = top;
      box.dispatchEvent(new Event("scroll"));
    });
  return { box, hook, scrollTo };
}

describe("useNewPosts", () => {
  it("counts posts that land below a reader who has scrolled up, until they are back at the bottom", () => {
    const { hook, scrollTo } = mount(old);
    scrollTo(-600);
    hook.rerender({ posts: [post(4, "2026-09-28T12:00:00Z"), post(3, "2026-09-28T11:00:00Z"), ...old] });
    expect(hook.result.current.count).toBe(2);
    scrollTo(0);
    expect(hook.result.current.count).toBe(0);
  });

  it("counts nothing for a reader at the bottom — the post is in view", () => {
    const { hook, scrollTo } = mount(old);
    scrollTo(-40);
    hook.rerender({ posts: [post(3, "2026-09-28T11:00:00Z"), ...old] });
    expect(hook.result.current.count).toBe(0);
  });

  it("does not count older pages loading above", () => {
    const { hook, scrollTo } = mount(old);
    scrollTo(-2000);
    hook.rerender({ posts: [...old, post(0, "2026-09-27T09:00:00Z")] });
    expect(hook.result.current.count).toBe(0);
  });

  it("jumps to the bottom for the reader's own new post instead of counting it", () => {
    const { box, hook, scrollTo } = mount(old);
    scrollTo(-600);
    hook.rerender({ posts: [post(3, "2026-09-28T11:00:00Z", ME), ...old] });
    expect(hook.result.current.count).toBe(0);
    expect(box.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  });

  it("the jump to the reader's own post does not animate for a reader who asked for reduced motion", () => {
    const matchMedia = vi.fn(() => ({ matches: true }) as MediaQueryList);
    vi.stubGlobal("matchMedia", matchMedia);
    try {
      const { box, hook, scrollTo } = mount(old);
      scrollTo(-600);
      hook.rerender({ posts: [post(3, "2026-09-28T11:00:00Z", ME), ...old] });
      expect(box.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: "auto" });
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("the pill's jump scrolls the box to the bottom", () => {
    const { box, hook, scrollTo } = mount(old);
    scrollTo(-600);
    act(() => hook.result.current.jumpToNewest());
    expect(box.scrollTo).toHaveBeenCalledWith(expect.objectContaining({ top: 0 }));
  });
});

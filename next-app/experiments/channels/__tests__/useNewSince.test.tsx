import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, renderHook } from "@testing-library/react";
import type { PostCard } from "@theta/api-client";
import { NewSinceDivider, useNewSince } from "../useNewSince";

const ME = 1;
const post = (id: number, createdAt: string, authorId = 2, isPinned = false) =>
  ({ id, createdAt, author: { id: authorId }, isPinned }) as unknown as PostCard;

// Newest first, as the page holds them.
const seenBefore = [post(2, "2026-09-28T10:00:00Z"), post(1, "2026-09-28T09:00:00Z")];
const twoNew = [post(4, "2026-09-28T12:00:00Z"), post(3, "2026-09-28T11:00:00Z"), ...seenBefore];

const seen = () => JSON.parse(localStorage.getItem("theta-channel-seen") ?? "{}") as Record<string, string>;
const lastTime = (createdAt: string) => localStorage.setItem("theta-channel-seen", JSON.stringify({ haven: createdAt }));

function mount(posts: PostCard[], { fresh = true, complete = true, meId = ME as number | null } = {}) {
  return renderHook((p) => useNewSince("haven", p.posts, p.meId, p.fresh, p.complete), {
    initialProps: { posts, fresh, complete, meId },
  });
}

describe("useNewSince", () => {
  beforeEach(() => localStorage.clear());

  it("puts the line above the first post that arrived since the last visit", () => {
    lastTime("2026-09-28T10:00:00Z");
    expect(mount(twoNew).result.current.id).toBe(3);
  });

  it("remembers the newest post as seen, for next time", () => {
    mount(twoNew);
    expect(seen().haven).toBe("2026-09-28T12:00:00Z");
  });

  it("keeps the line where it was for the whole visit, as the mark moves on", () => {
    lastTime("2026-09-28T10:00:00Z");
    const hook = mount(twoNew);
    hook.rerender({ posts: [post(5, "2026-09-28T13:00:00Z"), ...twoNew], fresh: true, complete: true, meId: ME });
    expect(hook.result.current.id).toBe(3);
  });

  it("draws no line on a first visit — nothing to compare with", () => {
    expect(mount(twoNew).result.current.id).toBeNull();
  });

  it("draws no line when the visit opened with nothing new, not even for a post that arrives while reading", () => {
    lastTime("2026-09-28T12:00:00Z");
    const hook = mount(twoNew);
    hook.rerender({ posts: [post(5, "2026-09-28T13:00:00Z"), ...twoNew], fresh: true, complete: true, meId: ME });
    expect(hook.result.current.id).toBeNull();
  });

  it("does not count the reader's own posts as new", () => {
    lastTime("2026-09-28T10:00:00Z");
    expect(mount([post(3, "2026-09-28T11:00:00Z", ME), ...seenBefore]).result.current.id).toBeNull();
  });

  it("waits for a fresh read: the cached posts shown on the way back hold nothing new", () => {
    lastTime("2026-09-28T10:00:00Z");
    const hook = mount(seenBefore, { fresh: false });
    expect(hook.result.current.id).toBeNull();
    hook.rerender({ posts: twoNew, fresh: true, complete: true, meId: ME });
    expect(hook.result.current.id).toBe(3);
  });

  it("waits for the older page when the oldest loaded post is already new", () => {
    lastTime("2026-09-28T08:00:00Z");
    const hook = mount(seenBefore, { complete: false });
    expect(hook.result.current.id).toBeNull();
    hook.rerender({ posts: seenBefore, fresh: true, complete: true, meId: ME });
    expect(hook.result.current.id).toBe(1);
  });

  it("reads back past an old pinned post: the group serves pins first, so it is not where the page ends", () => {
    lastTime("2026-09-28T08:00:00Z");
    const pin = post(9, "2026-01-01T00:00:00Z", 2, true);
    const hook = mount([...seenBefore, pin], { complete: false });
    expect(hook.result.current).toEqual({ id: null, older: true });
  });

  it("reads back when the page ends at the reader's own post after the mark: older posts may be new", () => {
    lastTime("2026-09-28T08:00:00Z");
    const hook = mount([post(2, "2026-09-28T10:00:00Z"), post(1, "2026-09-28T09:00:00Z", ME)], { complete: false });
    expect(hook.result.current).toEqual({ id: null, older: true });
  });

  it("asks for the older page while the line may be on it", () => {
    lastTime("2026-09-28T08:00:00Z");
    const hook = mount(seenBefore, { complete: false });
    expect(hook.result.current.older).toBe(true);
    hook.rerender({ posts: seenBefore, fresh: true, complete: true, meId: ME });
    expect(hook.result.current.older).toBe(false);
  });

  it("asks for no older page once the line is found, or when nothing is new", () => {
    lastTime("2026-09-28T10:00:00Z");
    expect(mount(twoNew, { complete: false }).result.current.older).toBe(false);
    localStorage.clear();
    lastTime("2026-09-28T12:00:00Z");
    expect(mount(twoNew, { complete: false }).result.current.older).toBe(false);
  });

  it("never moves the mark back (another tab, a deleted newest post)", () => {
    lastTime("2026-09-28T12:00:00Z");
    mount(seenBefore);
    expect(seen().haven).toBe("2026-09-28T12:00:00Z");
  });
});

describe("NewSinceDivider", () => {
  // jsdom has no layout: place the stream's box and the line by hand.
  function openAt(lineTop: number) {
    const box = document.createElement("div");
    box.style.overflowY = "auto";
    box.getBoundingClientRect = () => ({ top: 100 }) as DOMRect;
    box.scrollBy = vi.fn();
    document.body.appendChild(box);
    const spy = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ top: lineTop } as DOMRect);
    render(<NewSinceDivider />, { container: box });
    spy.mockRestore();
    return box.scrollBy as ReturnType<typeof vi.fn>;
  }

  it("opens the channel at the line when it is above the visible part of the stream", () => {
    expect(openAt(-1500)).toHaveBeenCalledWith({ top: -1600 - 48 });
  });

  it("leaves a stream alone whose line is already in view", () => {
    expect(openAt(400)).not.toHaveBeenCalled();
  });

  it("carries the date pill when it also starts a day, named for both", () => {
    const { getByRole } = render(<NewSinceDivider day="I dag" />);
    const line = getByRole("separator");
    expect(line.getAttribute("aria-label")).toBe("I dag, nye opslag siden sidst");
    expect(line.textContent).toBe("I dagNye");
  });
});

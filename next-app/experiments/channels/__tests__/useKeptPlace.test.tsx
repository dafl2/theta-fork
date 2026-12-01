import { describe, it, expect } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useKeptPlace } from "../useKeptPlace";

/** One visit to a channel: the box appears with `hasRows` posts drawn; returns its box. */
function visit(slug: string, hasRows = true) {
  const box = document.createElement("div");
  const hook = renderHook(() => useKeptPlace(slug, box, hasRows));
  const scrollTo = (top: number) =>
    act(() => {
      box.scrollTop = top;
      box.dispatchEvent(new Event("scroll"));
    });
  return { box, scrollTo, leave: () => hook.unmount() };
}

describe("useKeptPlace", () => {
  it("opens a channel where the reader left it", () => {
    const first = visit("a");
    first.scrollTo(-700);
    first.leave();
    expect(visit("a").box.scrollTop).toBe(-700);
  });

  it("opens at the bottom when the reader left it at the bottom", () => {
    const first = visit("b");
    first.scrollTo(-700);
    first.scrollTo(-40);
    first.leave();
    expect(visit("b").box.scrollTop).toBe(0);
  });

  it("keeps each channel's own place", () => {
    const c = visit("c");
    c.scrollTo(-300);
    c.leave();
    const d = visit("d");
    d.scrollTo(-900);
    d.leave();
    expect(visit("c").box.scrollTop).toBe(-300);
  });

  it("opens at the bottom when the posts are read afresh, not from the cache", () => {
    const first = visit("e");
    first.scrollTo(-700);
    first.leave();
    expect(visit("e", false).box.scrollTop).toBe(0);
  });
});

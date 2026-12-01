import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { CommentGapButton } from "../CommentGapButton";

/**
 * A feed card's preview carries only some of a thread's comments. A gap whose
 * number counts more than the card has must not reveal "the next 3" of the
 * rows it happens to hold — they can be far apart in the real thread. It loads
 * the thread first, then reveals the next 3 in true order.
 */
describe("a gap the preview only partly knows", () => {
  it("waits for the whole thread, then reveals the next 3 in order", () => {
    const onReveal = vi.fn();
    // Before the fetch: 3 scattered rows known, 42 counted.
    const partial = { beforeId: 3, afterId: null, hiddenIds: [33, 41, 42] };
    const { rerender } = render(<CommentGapButton gap={partial} kind="comment" count={42} onReveal={onReveal} />);

    fireEvent.click(screen.getByRole("button", { name: /42 kommentarer/ }));
    expect(onReveal).toHaveBeenCalledWith([]); // only starts the fetch

    // The whole thread has landed: every hidden row, in order.
    const full = { beforeId: 3, afterId: null, hiddenIds: Array.from({ length: 42 }, (_, i) => i + 4) };
    rerender(<CommentGapButton gap={full} kind="comment" count={42} onReveal={onReveal} />);
    expect(onReveal).toHaveBeenLastCalledWith([4, 5, 6]);
  });
});

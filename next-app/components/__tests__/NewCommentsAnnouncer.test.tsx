import { afterEach, describe, expect, it, vi } from "vitest";
import { act, render } from "@testing-library/react";

import { NewCommentsAnnouncer } from "../NewCommentsAnnouncer";
import type { ThreadComment } from "../CommentItem";

/** OSO-642: "N nye kommentarer" for a screen reader, when others' comments land on the post page. */

const comment = (id: number, authorId: number) => ({ id, author: { id: authorId } }) as unknown as ThreadComment;
const region = () => document.querySelector('[role="status"]');

describe("NewCommentsAnnouncer", () => {
  afterEach(() => vi.useRealTimers());

  it("says nothing for what was there, nor for your own, and adds up what lands in the gap", () => {
    vi.useFakeTimers();
    const { rerender } = render(<NewCommentsAnnouncer comments={undefined} currentUserId={1} />);
    rerender(<NewCommentsAnnouncer comments={[comment(10, 2)]} currentUserId={1} />);
    expect(region()?.textContent).toBe("");

    rerender(<NewCommentsAnnouncer comments={[comment(10, 2), comment(11, 1)]} currentUserId={1} />);
    expect(region()?.textContent).toBe("");

    rerender(<NewCommentsAnnouncer comments={[comment(10, 2), comment(11, 1), comment(12, 3)]} currentUserId={1} />);
    expect(region()?.textContent).toBe("1 ny kommentar");

    rerender(
      <NewCommentsAnnouncer
        comments={[comment(10, 2), comment(11, 1), comment(12, 3), comment(13, 2)]}
        currentUserId={1}
      />,
    );
    rerender(
      <NewCommentsAnnouncer
        comments={[comment(10, 2), comment(11, 1), comment(12, 3), comment(13, 2), comment(14, 4)]}
        currentUserId={1}
      />,
    );
    expect(region()?.textContent).toBe("1 ny kommentar");
    act(() => vi.advanceTimersByTime(5000));
    expect(region()?.textContent).toBe("2 nye kommentarer");
  });
});

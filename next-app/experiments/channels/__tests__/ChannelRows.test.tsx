import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import type { PostCard as Post } from "@theta/api-client";
import { ChannelRows } from "../ChannelRows";

vi.mock("@/components/PostCard", () => ({
  PostCard: ({ post, followOn }: { post: Post; followOn?: boolean }) => (
    <div data-row="">{`post ${post.id}${followOn ? " (follow-on)" : ""}`}</div>
  ),
}));
vi.mock("@/experiments/channels/useNewSince", () => ({
  NewSinceDivider: ({ day }: { day?: string | null }) => <div role="separator" aria-label={day ? `${day} + Nye` : "Nye"} />,
}));

const at = (daysAgo: number, minutes: number) => {
  const d = new Date();
  d.setHours(12, minutes, 0, 0);
  d.setDate(d.getDate() - daysAgo);
  return d.toISOString();
};
const post = (id: number, createdAt: string) =>
  ({ id, createdAt, author: { id: 7 }, isAnonymous: false, title: null, editedAt: null, isHidden: false }) as unknown as Post;

/** What a keyboard or a screen reader meets, in DOM order. */
function sequence(container: HTMLElement) {
  return [...container.querySelectorAll("[data-row], [role=separator]")].map((el) =>
    el.hasAttribute("data-row") ? el.textContent : `— ${el.getAttribute("aria-label")} —`,
  );
}

describe("ChannelRows", () => {
  it("renders the rows oldest first, each day's divider and the Nye line above their post", () => {
    // Newest first, as channelOrder hands them over.
    const posts = [post(4, at(0, 3)), post(3, at(0, 2)), post(2, at(0, 1)), post(1, at(1, 0))];
    const { container } = render(
      <ChannelRows posts={posts} newSinceId={3} allowAnonymousComments={false} onOpenThread={vi.fn()} />,
    );
    const day = /^— (?!Nye).+ —$/;
    const seq = sequence(container);
    expect(seq).toHaveLength(7);
    expect(seq[0]).toMatch(day); // yesterday's divider heads the stream
    expect(seq[1]).toBe("post 1");
    expect(seq[2]).toMatch(day); // today's, above post 2
    expect(seq.slice(3)).toEqual(["post 2", "— Nye —", "post 3", "post 4 (follow-on)"]);
  });

  it("draws ONE divider when the first new post also starts a day, as Slack does", () => {
    const posts = [post(3, at(0, 2)), post(2, at(0, 1)), post(1, at(1, 0))];
    const { container } = render(
      <ChannelRows posts={posts} newSinceId={2} allowAnonymousComments={false} onOpenThread={vi.fn()} />,
    );
    const seq = sequence(container);
    expect(seq).toHaveLength(5);
    expect(seq.slice(1)).toEqual(["post 1", "— I dag + Nye —", "post 2", "post 3 (follow-on)"]);
  });

  it("marks the post whose thread is open, and only that one", () => {
    const posts = [post(3, at(0, 2)), post(2, at(0, 1)), post(1, at(0, 0))];
    const { container, rerender } = render(
      <ChannelRows posts={posts} newSinceId={null} threadId={2} allowAnonymousComments={false} onOpenThread={vi.fn()} />,
    );
    const current = () => [...container.querySelectorAll("[aria-current=true]")].map((el) => el.textContent);
    expect(current()).toEqual(["post 2 (follow-on)"]);
    rerender(<ChannelRows posts={posts} newSinceId={null} threadId={null} allowAnonymousComments={false} onOpenThread={vi.fn()} />);
    expect(current()).toEqual([]);
  });
});

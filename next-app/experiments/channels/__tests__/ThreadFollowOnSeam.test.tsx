import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { CommentThread } from "@/components/CommentThread";
import type { ThreadComment } from "@/components/CommentItem";

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: null }) }));

const t0 = Date.parse("2026-09-28T10:00:00Z");

function reply(id: number, author: number, minute: number, over: Record<string, unknown> = {}): ThreadComment {
  return {
    id,
    parentId: null,
    author: { id: author, name: `Bruger ${author}`, avatar: { small: "", medium: "", large: "" } },
    authorAffiliation: null,
    isAnonymous: false,
    anonymousAuthorRef: null,
    bodyHtml: `<p>svar ${id}</p>`,
    attachments: [],
    createdAt: new Date(t0 + minute * 60_000).toISOString(),
    editedAt: null,
    reactions: { counts: [], mine: null },
    replyCount: 0,
    depth: 0,
    isHidden: false,
    state: "comment",
    can: { edit: false, delete: false, hide: false, unhide: false, react: false, reply: false, flag: false },
    ...over,
  } as unknown as ThreadComment;
}

function renderThread(comments: ThreadComment[], row: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <CommentThread comments={comments} postId={1} groupId={1} postPage row={row} />
    </QueryClientProvider>,
  );
}

/** Which replies are drawn with their author's name visible. */
function named(container: HTMLElement, ids: number[]) {
  return ids.filter((id) =>
    [...container.querySelectorAll(`#kommentar-${id} a, #kommentar-${id} span`)].some(
      (n) => n.textContent?.startsWith("Bruger") && !n.classList.contains("sr-only"),
    ),
  );
}

// The thread panel collapses a same-author run of replies like the stream
// does: the first keeps avatar and name, the rest are bare lines with the
// time in the gutter and the name for screen readers only.
describe("CommentThread's follow-on replies in the thread panel", () => {
  it("joins the same author's next replies and starts over for someone else", () => {
    const comments = [reply(1, 10, 0), reply(2, 10, 1), reply(3, 10, 2), reply(4, 11, 3), reply(5, 10, 4)];
    const { container } = renderThread(comments, true);
    expect(named(container, [1, 2, 3, 4, 5])).toEqual([1, 4, 5]);
    const joined = container.querySelector("#kommentar-2")!;
    expect(joined.querySelector(".sr-only")?.textContent).toBe("Bruger 10");
    expect(joined.querySelector("time")).not.toBeNull();
    expect(joined.querySelector("img, a[aria-hidden]")).toBeNull();
  });

  it("does not join across a reply whose own replies sit between them", () => {
    const comments = [reply(1, 10, 0, { replyCount: 1 }), reply(2, 10, 1)];
    const { container } = renderThread(comments, true);
    expect(named(container, [1, 2])).toEqual([1, 2]);
  });

  it("leaves normal mode's thread alone", () => {
    const comments = [reply(1, 10, 0), reply(2, 10, 1)];
    const { container } = renderThread(comments, false);
    expect(named(container, [1, 2])).toEqual([1, 2]);
  });
});

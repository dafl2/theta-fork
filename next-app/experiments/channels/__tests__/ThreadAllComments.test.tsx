import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
vi.mock("@/lib/api/theta", () => ({
  thetaApi: { user: vi.fn(), userMessaging: vi.fn() },
  dataOf: vi.fn(),
  pageOf: vi.fn(),
}));

function comment(id: number, parentId: number | null = null, replyCount = 0): ThreadComment {
  return {
    id,
    parentId,
    author: { id: 100 + id, name: `Bruger ${id}`, avatar: { small: "", medium: "", large: "" } },
    authorAffiliation: null,
    isAnonymous: false,
    anonymousAuthorRef: null,
    bodyHtml: `<p>Kommentar ${id}</p>`,
    attachments: [],
    createdAt: new Date(Date.UTC(2026, 7, 20, 10, id)).toISOString(),
    editedAt: null,
    reactions: { counts: [], mine: null },
    replyCount,
    depth: parentId == null ? 0 : 1,
    isHidden: false,
    can: { edit: false, delete: false, hide: false, unhide: false, react: false, reply: false, flag: false },
  } as unknown as ThreadComment;
}

/**
 * [Niels, 2026-09-29] Channel mode's thread panel shows EVERY comment: the post
 * page's cap of 10 top-level comments and the folded replies are for a page
 * you scroll, not for a panel you opened to read the thread.
 */
describe("the thread panel shows all comments", () => {
  it("draws every top-level comment and every reply, with no gap to open", () => {
    const top = Array.from({ length: 14 }, (_, i) => comment(i + 1, null, i === 0 ? 4 : 0));
    const replies = [51, 52, 53, 54].map((id) => comment(id, 1));
    render(
      <QueryClientProvider client={new QueryClient()}>
        <CommentThread
          comments={[...top, ...replies]}
          postId={1}
          groupId={1}
          postPage
          row
          totalTopLevelCount={14}
        />
      </QueryClientProvider>,
    );
    for (const c of [...top, ...replies]) {
      expect(screen.getByText(`Kommentar ${c.id}`)).toBeDefined();
    }
    expect(screen.queryByRole("button", { name: /Vis|flere|svar/i })).toBeNull();
  });
});

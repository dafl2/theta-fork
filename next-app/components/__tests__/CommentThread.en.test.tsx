import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LocaleProvider } from "@/lib/i18n/client";
import { CommentThread } from "../CommentThread";
import type { ThreadComment } from "../CommentItem";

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

/** The English path through a thread: the row's actions and the toggles. */
function comment(id: number, depth: number, parentId: number | null = null, anonymous = false): ThreadComment {
  return {
    id,
    parentId,
    author: anonymous ? null : { id: 100 + id, name: `User ${id}`, avatar: { small: "", medium: "", large: "" } },
    authorAffiliation: null,
    isAnonymous: anonymous,
    anonymousAuthorRef: null,
    bodyHtml: `<p>Body ${id}</p>`,
    attachments: [],
    createdAt: `2026-08-20T10:0${id}:00.000Z`,
    editedAt: null,
    reactions: { counts: [], mine: null },
    replyCount: 0,
    depth,
    isHidden: false,
    can: { edit: false, delete: false, hide: false, unhide: false, react: true, reply: true, flag: true },
  } as unknown as ThreadComment;
}

function renderEn(comments: ThreadComment[]) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <LocaleProvider locale="en" enabled>
      <QueryClientProvider client={qc}>
        <CommentThread comments={comments} postId={1} groupId={1} />
      </QueryClientProvider>
    </LocaleProvider>,
  );
}

describe("CommentThread in English", () => {
  it("labels a comment's actions and an anonymous author in English", () => {
    renderEn([comment(1, 0, null, true)]);
    expect(screen.getByText("Anonymous")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "React" }).length).toBeGreaterThan(0);
    expect(screen.getByRole("button", { name: "Reply" })).toBeInTheDocument();
    // Report is in the comment's ⋮ menu, with Edit and Hide.
    expect(screen.queryByRole("button", { name: "Report" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Actions for/ }));
    expect(screen.getByRole("menuitem", { name: "Report" })).toBeInTheDocument();
  });

  it("offers the rest of a long thread in English", () => {
    // More top-level comments than the view shows by default (OSO-646): the
    // rest sit behind one gap button that counts them.
    renderEn(Array.from({ length: 11 }, (_, i) => comment(i + 1, 0)));
    expect(screen.getByRole("button", { name: /^\d+ comments$/ })).toBeInTheDocument();
  });
});

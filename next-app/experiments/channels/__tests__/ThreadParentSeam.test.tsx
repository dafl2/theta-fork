import { describe, it, expect, vi } from "vitest";
import { render } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PostCard as V1PostCard } from "@theta/api-client";
import { PostCard } from "@/components/PostCard";

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: { id: 10, username: "test", name: "Test User", avatar_template: "" } }),
}));

const createdAt = new Date(Date.now() - 4 * 3600_000 - 60_000).toISOString();

const post = {
  id: 1,
  group: { id: 2, name: "Gruppe", slug: "gruppe" },
  author: { id: 10, name: "Test User", avatar: { small: "", medium: "https://example.test/a.jpg", large: "" } },
  authorAffiliation: null,
  isAnonymous: false,
  anonymousAuthorRef: null,
  title: null,
  bodyHtml: "<p>Hej</p>",
  excerpt: "Hej",
  attachments: [],
  polls: [],
  createdAt,
  publishedAt: createdAt,
  bumpedAt: createdAt,
  editedAt: null,
  replyCount: 0,
  reactions: { counts: [], mine: null },
  comments: [],
  isPinned: false,
  isBookmarked: false,
  viewerLastSeenAt: null,
  unreadCommentCount: 0,
  isHidden: false,
  broadcast: null,
  can: { edit: false, delete: false, hide: false, unhide: false, react: true, comment: true, flag: false },
  permalink: "/grupper/gruppe/opslag/1",
} as unknown as V1PostCard;


function renderDetail(threadParent: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PostCard post={post} variant="detail" threadParent={threadParent} />
    </QueryClientProvider>,
  );
}

// Channel mode's thread panel draws its parent post as a channel row, not the
// feed's card: no frame, no "Synes godt om / Kommenter" bar but reaction
// chips, and the reply box docked to the panel's bottom.
describe("PostCard as the thread panel's parent", () => {
  it("is a frameless row with reaction chips and a docked 'Svar' box", () => {
    const { container, queryByRole, getByRole } = renderDetail(true);
    expect(container.firstElementChild!.className).not.toMatch(/rounded-card|border/);
    expect(queryByRole("button", { name: /Kommenter/ })).toBeNull();
    expect(getByRole("button", { name: "Tilføj reaktion" })).toBeTruthy();
    // The thread is right there: no "Svar" button that would open it again.
    expect(queryByRole("button", { name: "Svar" })).toBeNull();
    const box = getByRole("textbox", { name: "Skriv en kommentar" });
    expect(box.getAttribute("data-placeholder")).toBe("Svar …");
    expect(box.closest(".sticky")).not.toBeNull();
  });

  it("keeps the post page's card, action bar and comment box without it", () => {
    const { container, getByRole, queryByRole } = renderDetail(false);
    expect(container.firstElementChild!.className).toMatch(/rounded-card/);
    expect(getByRole("button", { name: /Kommenter/ })).toBeTruthy();
    expect(queryByRole("button", { name: "Tilføj reaktion" })).toBeNull();
    const box = getByRole("textbox", { name: "Skriv en kommentar" });
    expect(box.getAttribute("data-placeholder")).not.toBe("Svar …");
    expect(box.closest(".sticky")).toBeNull();
  });
});

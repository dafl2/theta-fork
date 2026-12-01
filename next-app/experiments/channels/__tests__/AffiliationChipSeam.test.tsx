import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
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
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: null }) }));

const post = {
  id: 1,
  group: { id: 2, name: "Undergruppe", slug: "undergruppe" },
  author: { id: 10, name: "Test User", avatar: { small: "", medium: "", large: "" } },
  authorAffiliation: { id: 1, name: "Overgruppen", slug: "overgruppen" },
  isAnonymous: false,
  anonymousAuthorRef: null,
  title: null,
  bodyHtml: "<p>Hej</p>",
  excerpt: "Hej",
  attachments: [],
  polls: [],
  createdAt: new Date().toISOString(),
  publishedAt: new Date().toISOString(),
  bumpedAt: new Date().toISOString(),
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
  can: { edit: false, delete: false, hide: false, unhide: false, react: false, comment: false, flag: false },
  permalink: "/grupper/undergruppe/opslag/1",
} as unknown as V1PostCard;

function renderCard(variant: "feed" | "channel") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <PostCard post={post} variant={variant} />
    </QueryClientProvider>,
  );
  return screen.getByRole("link", { name: /Overgruppen/ });
}

// A channel row shows the parent-group admin mark as the ✓ alone; the name
// stays in the title and the link's accessible name.
describe("PostCard's affiliation chip in a channel row", () => {
  it("is icon-only in the channel variant", () => {
    const chip = renderCard("channel");
    expect(chip.textContent).toBe("");
    expect(chip.getAttribute("aria-label")).toBe("Administrator i overgruppen Overgruppen");
    expect(chip.getAttribute("href")).toBe("/grupper/overgruppen");
  });

  it("keeps the group name in the feed", () => {
    const chip = renderCard("feed");
    expect(chip.textContent).toBe("Overgruppen");
    expect(chip.getAttribute("aria-label")).toBeNull();
  });
});

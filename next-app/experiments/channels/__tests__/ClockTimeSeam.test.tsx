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
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: null }) }));

// Four hours ago, so the feed's relative bucket ("4t") and the clock differ.
const createdAt = new Date(Date.now() - 4 * 3600_000 - 60_000).toISOString();

const post = {
  id: 1,
  group: { id: 2, name: "Gruppe", slug: "gruppe" },
  author: { id: 10, name: "Test User", avatar: { small: "", medium: "", large: "" } },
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
  can: { edit: false, delete: false, hide: false, unhide: false, react: false, comment: false, flag: false },
  permalink: "/grupper/gruppe/opslag/1",
} as unknown as V1PostCard;

function renderTime(variant: "feed" | "channel") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const { container } = render(
    <QueryClientProvider client={qc}>
      <PostCard post={post} variant={variant} />
    </QueryClientProvider>,
  );
  return container.querySelector(`time[datetime="${createdAt}"]`)!;
}

// A channel row sits under a day divider, so it shows the clock (Slack's
// "14.05") with the full date on hover; the feed keeps its relative time.
describe("PostCard's timestamp in a channel row", () => {
  it("is the clock time with the full date as its title in the channel variant", () => {
    const time = renderTime("channel");
    const d = new Date(createdAt);
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    expect(time.textContent).toBe(`${hh}.${mm}`);
    expect(time.getAttribute("title")).toContain(String(d.getFullYear()));
    expect(time.getAttribute("title")).toContain(`${hh}.${mm}`);
  });

  it("stays relative in the feed", () => {
    const time = renderTime("feed");
    expect(time.textContent).toBe("4t");
    expect(time.getAttribute("title")).toBeNull();
  });
});

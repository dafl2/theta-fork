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
  can: { edit: false, delete: false, hide: false, unhide: false, react: false, comment: false, flag: false },
  permalink: "/grupper/gruppe/opslag/1",
} as unknown as V1PostCard;

function renderRow(variant: "feed" | "channel", followOn: boolean) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <PostCard post={post} variant={variant} followOn={followOn} />
    </QueryClientProvider>,
  );
}

// A follow-on (same author, minutes later) drops avatar and name like Slack;
// the name stays for screen readers and the time moves to the gutter.
describe("PostCard's follow-on channel row", () => {
  it("hides the avatar and name link, keeping the name for screen readers", () => {
    const { container, getAllByText } = renderRow("channel", true);
    expect(getAllByText("Test User").map((el) => el.className)).toEqual(["sr-only"]);
    expect(container.querySelector('img[alt="Test User"]')).toBeNull();
    expect(container.querySelectorAll("time")).toHaveLength(1);
    expect(container.querySelector("time")!.closest(".group-hover\\/row\\:opacity-100")).not.toBeNull();
  });

  it("keeps the full header on a channel row that starts a run, and in the feed", () => {
    for (const variant of ["channel", "feed"] as const) {
      const { container, getAllByText, unmount } = renderRow(variant, variant === "feed");
      expect(getAllByText("Test User").some((el) => !el.className.includes("sr-only"))).toBe(true);
      expect(container.querySelector('img[alt="Test User"]')).not.toBeNull();
      unmount();
    }
  });
});

// Slack's avatar is a mouse target only: the name beside it is the same link,
// so a channel row costs the keyboard one stop for its author, not two.
describe("PostCard's channel row author links", () => {
  const tabStops = (container: HTMLElement) =>
    [...container.querySelectorAll('a[href="/profil/10"]')].filter((a) => a.getAttribute("tabindex") !== "-1");

  it("takes the avatar out of the tab order in a channel row", () => {
    const { container } = renderRow("channel", false);
    expect(container.querySelectorAll('a[href="/profil/10"]')).toHaveLength(2);
    expect(tabStops(container).map((a) => a.textContent)).toEqual(["Test User"]);
  });

  it("keeps both links in the feed", () => {
    const { container } = renderRow("feed", false);
    expect(tabStops(container)).toHaveLength(2);
  });
});

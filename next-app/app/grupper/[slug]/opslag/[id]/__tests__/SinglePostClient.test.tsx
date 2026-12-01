import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import SinglePostClient from "../SinglePostClient";
import { __resetRouteHistory, recordRoute } from "@/lib/routeHistory";

/**
 * ============================================================================
 * THE POST'S OWN PAGE HAS ONE HEADER, AND IT IS THE CARD'S (OSO-584 §5)
 * ============================================================================
 *
 * This page used to draw a `lg:hidden` back bar of its own — full width, a
 * `border-b`, a chevron and the group name in `text-sm font-medium` — while
 * leaving `PostCard`'s group eyebrow switched off, because nobody passed
 * `showGroup`. So the one fact the header carries was told twice, in two
 * shapes, on two different breakpoint schedules: the bar below `lg`, the group
 * sidebar at `lg` and up, and nothing at all in between.
 *
 * The bar is gone and the prop is passed. The card says where you are.
 *
 * Since OSO-774/OSO-1315 that header is the group's TAB across the card's
 * top, as in /feed, and there is no back chip above it (below).
 *
 * `PostCard` is stubbed rather than rendered: what is being asserted is the
 * page's decision about its own header, and the real card would drag a feed
 * item's worth of queries in to answer it. `PostCard.test.tsx` owns what the
 * tab then looks like.
 */
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({
    href,
    children,
    ...rest
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));

const back = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ back }),
  useSearchParams: () => new URLSearchParams(),
}));

vi.mock("@/components/PostCard", () => ({
  PostCard: ({ showGroup, variant }: { showGroup?: boolean; variant?: string }) => (
    <div data-testid="post-card" data-show-group={String(Boolean(showGroup))} data-variant={variant} />
  ),
}));

vi.mock("@/components/GroupInfoSidebar", () => ({
  GroupInfoSidebar: () => <aside data-testid="group-sidebar" />,
}));

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useNotifications", () => ({ useMarkOpenedRead: () => {} }));

vi.mock("@/lib/hooks/useFeedItem", () => ({
  useFeedItem: () => ({
    data: {
      id: 7,
      excerpt: "Et opslag",
      group: { id: 1, name: "Danmarks Digitale Frivillige - Admins og Moderatorer", slug: "ddf" },
      comments: [],
    },
    isLoading: false,
  }),
  postKey: (id: number) => ["post", id],
}));

vi.mock("@/lib/hooks/useGroupPage", () => ({
  useV1Group: () => ({
    data: {
      id: 1,
      slug: "ddf",
      name: "Danmarks Digitale Frivillige - Admins og Moderatorer",
      allowAnonymousPosts: false,
    },
  }),
}));

async function renderPage() {
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <SinglePostClient params={Promise.resolve({ slug: "ddf", id: "7" })} postId={7} />
      </Suspense>,
    );
  });
}

const FEED = "/grupper/ddf";
const POST = "/grupper/ddf/opslag/7";

/** Where the reader is standing while the page renders. */
function standingOn(path: string) {
  window.history.replaceState({}, "", path);
}

function freshPage() {
  back.mockClear();
  __resetRouteHistory();
  standingOn(POST);
}

describe("SinglePostClient", () => {
  beforeEach(freshPage);

  it("asks the card for its group tab instead of drawing a bar of its own", async () => {
    await renderPage();

    const card = screen.getByTestId("post-card");
    expect(card.getAttribute("data-show-group")).toBe("true");
    expect(card.getAttribute("data-variant")).toBe("detail");
  });

  it("draws no mobile bar of its own — the tab names the group there", async () => {
    await renderPage();

    // The bar was this page's only `lg:hidden` element.
    expect(document.body.querySelector(".lg\\:hidden")).toBeNull();
  });

  /**
   * The group is named once, by the tab on the card. The right-hand column
   * starts with "Om", level with the card — no heading above it.
   */
  it("puts no group heading above the desktop sidebar", async () => {
    await renderPage();

    expect(screen.queryByRole("heading", { name: /Danmarks Digitale Frivillige/ })).toBeNull();
  });
});

/**
 * OSO-774 + OSO-1315 (Niels, 11 Nov 2026): the card's group tab ("Haven ›",
 * as on /feed) is the way to the group at every width, and the browser's own
 * back is the way back. A "‹ Haven" chip above it would point the other way
 * at the same place.
 */
describe("the way back is the browser's", () => {
  beforeEach(freshPage);

  it("draws no back chip above the card, whoever came from where", async () => {
    recordRoute(FEED);
    await renderPage();

    expect(screen.queryAllByRole("link")).toHaveLength(0);
    expect(screen.getByTestId("post-card").getAttribute("data-show-group")).toBe("true");
  });

  it("draws none for a reader who arrived on a shared link either", async () => {
    await renderPage();

    expect(screen.queryAllByRole("link")).toHaveLength(0);
  });
});

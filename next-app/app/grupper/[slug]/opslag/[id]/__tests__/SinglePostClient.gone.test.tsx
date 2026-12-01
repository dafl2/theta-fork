import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, render, screen, waitFor } from "@testing-library/react";
import { Suspense } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { ThetaError, type Post } from "@theta/api-client";
import SinglePostClient from "../SinglePostClient";
import { postKey } from "@/lib/hooks/useFeedItem";
import { getPost } from "@/lib/api/posts";

/**
 * ============================================================================
 * "FINDES IKKE" IS AN ANSWER, AND IT OUTRANKS EVERYTHING STALE (OSO-675)
 * ============================================================================
 *
 * `SinglePostClient.test.tsx` mocks `useFeedItem` away, because what it
 * describes is the page's header. What THIS file describes is the page's
 * decision about a post that does not resolve, and that decision lives in the
 * seam between the REAL hook and the page — so the hook runs for real here,
 * against a mocked `getPost`, inside a real query client.
 *
 * Two review findings from OSO-673 sit in that seam:
 *
 *  1. `/grupper/x/opslag/12abc` is not an address. The server's `parsePostId`
 *     says `null`, the client used to say `parseInt -> 12` — and rendered
 *     post 12 under a URL that names no post. The parsed id is a prop now, so
 *     a segment that is not an address must fetch NOTHING and land on
 *     "findes ikke".
 *
 *  2. react-query keeps `data` when a refetch fails, so a post the server had
 *     just REFUSED stayed on screen: the server-seeded copy through the mount
 *     re-read's 404, and a post deleted mid-view through the 1 Hz poll's. A
 *     terminal `notFound` wins now — and ONLY `notFound` (D7 folds "deleted"
 *     and "access lost" into it server-side): every other failure, 4xx or
 *     5xx, keeps what the reader is looking at.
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

vi.mock("next/navigation", () => ({
  useRouter: () => ({ back: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
  usePathname: () => null,
}));

vi.mock("@/components/PostCard", () => ({
  PostCard: () => <div data-testid="post-card" />,
}));

vi.mock("@/components/GroupInfoSidebar", () => ({
  GroupInfoSidebar: () => <aside data-testid="group-sidebar" />,
}));

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));

vi.mock("@/lib/hooks/useGroupPage", () => ({
  useV1Group: () => ({ data: undefined }),
}));

vi.mock("@/lib/api/posts", () => ({ getPost: vi.fn() }));

const mockedGetPost = vi.mocked(getPost);

/** The page reads `excerpt`/`title`; the card itself is stubbed above. */
function somePost(id: number): Post {
  return { id, title: null, excerpt: "Et opslag", comments: [] } as unknown as Post;
}

/** What `getPost` resolves: a full-document Pollable tick. */
function fullDocument(post: Post) {
  return { unchanged: false as const, data: post, state: "s1", pollAfterMs: null };
}

/** D7's answer for "gone" AND for "no longer yours to read" — the same 404. */
function notFound() {
  return new ThetaError({ code: "notFound", message: "Findes ikke", status: 404 });
}

let queryClient: QueryClient;

async function renderPage(postId: number | null, initialPost?: Post | null) {
  // `retryDelay: 0` so the 5xx case's two `retryUnlessRefused` retries do not
  // sit through real backoff; it changes nothing about WHETHER retries happen.
  queryClient = new QueryClient({ defaultOptions: { queries: { retryDelay: 0 } } });
  await act(async () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Suspense fallback={null}>
          <SinglePostClient
            params={Promise.resolve({ slug: "ddf", id: postId === null ? "12abc" : String(postId) })}
            postId={postId}
            initialPost={initialPost}
          />
        </Suspense>
      </QueryClientProvider>,
    );
  });
}

const GONE = /Opslaget findes ikke/;

beforeEach(() => {
  mockedGetPost.mockReset();
  // The REAL 1 Hz interval runs under real timers here, so a tick can land in
  // the gap between a test's explicit seedings. The default answer is a read
  // that never resolves — react-query just dedupes behind it — rather than a
  // bare `vi.fn()` whose `undefined` would TypeError inside the queryFn on a
  // loaded CI box.
  mockedGetPost.mockImplementation(() => new Promise(() => {}));
});

afterEach(() => {
  queryClient?.clear();
});

describe("an address that is not an address", () => {
  it("renders 'findes ikke' for a bad id — and asks the server for nothing", async () => {
    await renderPage(null);

    // Not the skeleton (the old forever-wait), not some post the old
    // `parseInt` would have invented from the digits at the front.
    expect(screen.getByText(GONE)).toBeTruthy();
    expect(document.querySelector(".animate-pulse")).toBeNull();
    expect(screen.queryByTestId("post-card")).toBeNull();
    expect(mockedGetPost).not.toHaveBeenCalled();
  });

  /**
   * No card, so no group tab: a chip links to the group. Nothing is behind a
   * freshly opened page, so it is a link up, not a "‹" (OSO-1315).
   */
  it("links up to the group, with no chevron when nothing is behind the page", async () => {
    await renderPage(null);

    const chip = screen.getByRole("link", { name: "Diskussionen" });
    expect(chip.getAttribute("href")).toMatch(/^\/grupper\/[^/]+$/);
    expect(chip.querySelector("polyline")).toBeNull();
  });

  it("opens at the top — a notification's #kommentar anchor has nothing to land on", async () => {
    const scrollTo = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
    try {
      await renderPage(null);
      expect(scrollTo).toHaveBeenCalledWith(0, 0);
    } finally {
      scrollTo.mockRestore();
    }
  });
});

describe("a refusal after a remembered copy", () => {
  it("lets the mount re-read's 404 win over the server-rendered seed", async () => {
    mockedGetPost.mockRejectedValue(notFound());

    await renderPage(7, somePost(7));

    // The seed is still IN the cache — react-query keeps `data` on error.
    // The page must answer from the refusal anyway.
    await waitFor(() => expect(screen.queryByTestId("post-card")).toBeNull());
    expect(screen.getByText(GONE)).toBeTruthy();
    expect(queryClient.getQueryData(postKey(7))).toBeTruthy();
  });

  it("clears a post deleted mid-view the same way — the poll's 404 is the same answer", async () => {
    mockedGetPost.mockResolvedValueOnce(fullDocument(somePost(7)));

    await renderPage(7);
    await screen.findByTestId("post-card");

    mockedGetPost.mockRejectedValue(notFound());
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: postKey(7) });
    });

    await waitFor(() => expect(screen.queryByTestId("post-card")).toBeNull());
    expect(screen.getByText(GONE)).toBeTruthy();
  });

  /**
   * THE PREDICATE'S BOUNDARY, one case per status class. Only `notFound` may
   * clear the screen: D7 already folds "deleted" and "access lost" into that
   * one code server-side, so a 401 (session died), a 403, a 429 from this
   * page's own polling, and a 500 are all things to keep showing the post
   * through — not things to call "findes ikke".
   */
  it.each([
    [401, "unauthenticated"],
    [403, "forbidden"],
    [429, "rateLimited"],
    [500, "internalError"],
  ] as const)("keeps the remembered post through a %i — only notFound clears the screen", async (status, code) => {
    mockedGetPost.mockResolvedValueOnce(fullDocument(somePost(7)));

    await renderPage(7);
    await screen.findByTestId("post-card");

    mockedGetPost.mockRejectedValue(
      new ThetaError({ code, message: `HTTP ${status}`, status }),
    );
    await act(async () => {
      await queryClient.refetchQueries({ queryKey: postKey(7) });
    });

    // The query IS in error state before the card is asserted on — this is
    // the same re-render the 404 cases wait for, so "still shown" here means
    // the page decided to keep it, not that the update had not landed yet.
    await waitFor(() =>
      expect(queryClient.getQueryState(postKey(7))?.status).toBe("error"),
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(screen.getByTestId("post-card")).toBeTruthy();
    expect(screen.queryByText(GONE)).toBeNull();
  });

  it("stops the 1 Hz poll once the answer is a terminal notFound", async () => {
    mockedGetPost.mockRejectedValue(notFound());

    await renderPage(7, somePost(7));
    await waitFor(() => expect(screen.getByText(GONE)).toBeTruthy());

    // A tab parked on "findes ikke" used to keep asking once a second — each
    // request refused, each one charged to the viewer's rate bucket. One full
    // interval later, nothing more has been sent.
    const asked = mockedGetPost.mock.calls.length;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 1300));
    });
    expect(mockedGetPost.mock.calls.length).toBe(asked);
  });
});

describe("a failure that is not an answer", () => {
  it("offers a retry — never 'findes ikke' — when the first read dies on a 500", async () => {
    mockedGetPost.mockRejectedValue(
      new ThetaError({ code: "internalError", message: "HTTP 500", status: 500 }),
    );

    await renderPage(7);

    // `GroupLayoutClient`'s neutral arm: what happened, and the retry a
    // refusal deliberately does not offer.
    await waitFor(() =>
      expect(screen.getByText(/Opslaget kunne ikke indlæses/)).toBeTruthy(),
    );
    expect(screen.getByRole("button", { name: /Prøv igen/ })).toBeTruthy();
    expect(screen.queryByText(GONE)).toBeNull();
  });
});

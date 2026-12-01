import { describe, it, expect, vi, beforeEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { Suspense } from "react";
import { ThetaError } from "@theta/api-client";
import ChannelPage from "../routes/ChannelPage";
import { CODE_BLOCKS } from "@/experiments/channels/codeBlocks";

/**
 * A channel that cannot be read must not be a dead end (OSO-855): on a phone
 * there is no sidebar beside it, so the error offers the way back to the list
 * and a retry — and a failed read of the posts must not claim the channel is
 * empty. Everything but the page's own decision is stubbed.
 */
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("@/components/PostCard", () => ({ PostCard: () => <div data-testid="post-card" /> }));
vi.mock("@/components/PostComposer", () => ({ PostComposer: () => null }));
vi.mock("@/experiments/channels/ChannelHeader", () => ({ ChannelHeader: () => <header /> }));
vi.mock("@/experiments/channels/useLiveHead", () => ({ useLiveHead: () => {} }));
const visitStamp = vi.hoisted(() => vi.fn());
vi.mock("@/experiments/channels/useVisitStamp", () => ({ useVisitStamp: visitStamp }));
vi.mock("@/experiments/channels/useFocusReplyBox", () => ({ useFocusReplyBox: () => {} }));
vi.mock("@/experiments/channels/useThreadParam", () => ({
  useThreadParam: () => ({ threadId: null, openThread: vi.fn(), closeThread: vi.fn() }),
}));
vi.mock("@/lib/hooks/useFeedItem", () => ({ useFeedItem: () => ({ data: undefined }) }));
vi.mock("@/lib/hooks/useInfiniteScrollRef", () => ({ useInfiniteScrollRef: () => () => {} }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useConversations", () => ({ useMe: () => ({ data: undefined }) }));
let newSince = { id: null as number | null, older: false };
vi.mock("@/experiments/channels/useNewSince", () => ({ useNewSince: () => newSince, NewSinceDivider: () => <hr /> }));

const refetchGroup = vi.fn();
const refetchPosts = vi.fn();
let groupResult: Record<string, unknown>;
let postsResult: Record<string, unknown>;
vi.mock("@/lib/hooks/useGroupPage", () => ({
  useV1Group: () => groupResult,
  useV1GroupPosts: () => postsResult,
}));

const group = {
  id: 1,
  slug: "haven",
  name: "Haven",
  coverImageUrl: null,
  welcomeGreeting: "Havens egen hilsen.",
  allowAnonymousPosts: false,
  viewerMembership: { status: "active" },
  can: { readContent: true, createPost: false },
};
const noPosts = { data: undefined, hasNextPage: false, isFetchingNextPage: false, fetchNextPage: vi.fn(), refetch: refetchPosts };

async function renderChannel() {
  // `use(params)` suspends once, even on a settled promise.
  const params = Promise.resolve({ slug: "haven" });
  await act(async () => {
    render(
      <Suspense>
        <ChannelPage params={params} />
      </Suspense>,
    );
  });
}

describe("ChannelPage — a channel that could not be read", () => {
  beforeEach(() => {
    refetchGroup.mockClear();
    refetchPosts.mockClear();
    newSince = { id: null, older: false };
    postsResult = { ...noPosts, isLoading: false, isError: false };
  });

  it("offers a retry and the way back to the list when the group fails to load", async () => {
    groupResult = { data: undefined, error: new Error("503"), refetch: refetchGroup };
    await renderChannel();
    fireEvent.click(await screen.findByRole("button", { name: /Prøv igen|Try again/ }));
    expect(refetchGroup).toHaveBeenCalled();
    expect(screen.getByRole("link", { name: /Tilbage til grupper|Back to groups/ })).toHaveAttribute("href", "/gruppe-kanal");
  });

  it("offers only the way back for a group that does not exist", async () => {
    groupResult = { data: undefined, error: new ThetaError({ code: "notFound", message: "x", status: 404 }), refetch: refetchGroup };
    await renderChannel();
    expect(await screen.findByRole("link", { name: /Tilbage til grupper|Back to groups/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Prøv igen|Try again/ })).toBeNull();
  });

  it("says the posts failed, not that the channel is empty, and retries them", async () => {
    groupResult = { data: group, error: null, refetch: refetchGroup };
    postsResult = { ...noPosts, isLoading: false, isError: true };
    await renderChannel();
    expect(await screen.findByText(/Opslagene kunne ikke indlæses|Couldn't load the posts/)).toBeInTheDocument();
    expect(screen.queryByText(/Ingen opslag endnu|No posts yet/)).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Prøv igen|Try again/ }));
    expect(refetchPosts).toHaveBeenCalled();
  });

  it("keeps a loaded channel when a background refetch of its posts fails", async () => {
    groupResult = { data: group, error: null, refetch: refetchGroup };
    // react-query keeps `data` and sets `isError` when a refetch fails.
    postsResult = { ...noPosts, data: { pages: [{ items: [] }] }, isLoading: false, isError: true };
    await renderChannel();
    expect(screen.getByText("Havens egen hilsen.")).toBeInTheDocument();
    expect(screen.queryByText(/Opslagene kunne ikke indlæses|Couldn't load the posts/)).toBeNull();
  });
});

describe("ChannelPage — the channel intro (the group's Velkomsthilsen)", () => {
  const intro = () => screen.queryByRole("article", { name: /Velkomsthilsen fra Haven|Welcome greeting from Haven/ });
  const onePost = { pages: [{ items: [{ id: 7, createdAt: "2026-09-01T10:00:00Z" }] }] };

  beforeEach(() => {
    groupResult = { data: group, error: null, refetch: refetchGroup };
  });

  it("is all an empty channel shows", async () => {
    postsResult = { ...noPosts, isLoading: false, isError: false };
    await renderChannel();
    expect(intro()).not.toBeNull();
    expect(screen.getByText("Havens egen hilsen.")).toBeInTheDocument();
  });

  it("sits above the oldest post once the last page is in", async () => {
    postsResult = { ...noPosts, data: onePost, isLoading: false, isError: false };
    await renderChannel();
    // Each post sits in a row wrapper (the open thread's tint).
    const rows = screen.getByTestId("post-card").parentElement!.parentElement!;
    // Oldest first in the DOM: the stream's first row, read first.
    expect(rows.firstElementChild).toBe(intro());
  });

  it("waits while older posts are still to load", async () => {
    postsResult = { ...noPosts, data: onePost, hasNextPage: true, isLoading: false, isError: false };
    await renderChannel();
    expect(screen.getByTestId("post-card")).toBeInTheDocument();
    expect(intro()).toBeNull();
  });

  it("stays when a background refetch fails", async () => {
    postsResult = { ...noPosts, data: onePost, isLoading: false, isError: true };
    await renderChannel();
    expect(intro()).not.toBeNull();
  });
});

describe("ChannelPage — the visit stamp", () => {
  beforeEach(() => {
    visitStamp.mockClear();
    postsResult = { ...noPosts, isLoading: false, isError: false };
  });

  it("stamps a member's visit", async () => {
    groupResult = { data: group, error: null, refetch: refetchGroup };
    await renderChannel();
    expect(visitStamp).toHaveBeenLastCalledWith("haven", true);
  });

  it("does not stamp for an admin of a group above, who has no membership here (OSO-1528)", async () => {
    groupResult = {
      data: { ...group, viewerMembership: { status: "active", role: "admin", isInherited: true } },
      error: null,
      refetch: refetchGroup,
    };
    await renderChannel();
    expect(visitStamp).toHaveBeenLastCalledWith("haven", false);
  });
});

describe("ChannelPage — while the channel loads", () => {
  // The loader comes after its second (`ui/Loading`).
  const loader = () => screen.findByRole("status", {}, { timeout: 2000 });

  it("draws the loader, not a blank stream, while the posts are on the way", async () => {
    groupResult = { data: group, error: null, refetch: refetchGroup };
    postsResult = { ...noPosts, isLoading: true, isError: false };
    await renderChannel();
    expect(await loader()).toHaveTextContent(/Indlæser|Loading/);
    expect(screen.queryByRole("article", { name: /Velkomsthilsen fra Haven|Welcome greeting from Haven/ })).toBeNull();
  });

  it("draws the channel's frame with the loader while the group is on the way", async () => {
    groupResult = { data: undefined, error: null, refetch: refetchGroup };
    postsResult = { ...noPosts, isLoading: false, isError: false };
    await renderChannel();
    expect(await loader()).toHaveTextContent(/Indlæser|Loading/);
  });

  it("drops the loader once the posts are in", async () => {
    groupResult = { data: group, error: null, refetch: refetchGroup };
    postsResult = { ...noPosts, data: { pages: [{ items: [] }] }, isLoading: false, isError: false };
    await renderChannel();
    expect(screen.queryByRole("status")).toBeNull();
  });
});

describe("ChannelPage — reading back to the \"Nye\" line", () => {
  const fetchNextPage = vi.fn();
  const pages = (n: number) => ({ pages: Array.from({ length: n }, (_, i) => ({ items: [{ id: 100 - i, createdAt: "2026-09-01T10:00:00Z" }] })) });

  beforeEach(() => {
    fetchNextPage.mockClear();
    groupResult = { data: group, error: null, refetch: refetchGroup };
  });

  it("reads the older page when the line is on it", async () => {
    newSince = { id: null, older: true };
    postsResult = { ...noPosts, data: pages(1), hasNextPage: true, fetchNextPage, isLoading: false, isError: false };
    await renderChannel();
    expect(fetchNextPage).toHaveBeenCalledTimes(1);
  });

  it("does not read back when the line is found", async () => {
    newSince = { id: 100, older: false };
    postsResult = { ...noPosts, data: pages(1), hasNextPage: true, fetchNextPage, isLoading: false, isError: false };
    await renderChannel();
    expect(fetchNextPage).not.toHaveBeenCalled();
  });

  it("stops after five pages, and after a failed read", async () => {
    newSince = { id: null, older: true };
    postsResult = { ...noPosts, data: pages(5), hasNextPage: true, fetchNextPage, isLoading: false, isError: false };
    await renderChannel();
    postsResult = { ...noPosts, data: pages(2), hasNextPage: true, fetchNextPage, isFetchNextPageError: true, isLoading: false, isError: false };
    await renderChannel();
    expect(fetchNextPage).not.toHaveBeenCalled();
  });
});

describe("ChannelPage — a fenced code block", () => {
  it("scrolls inside its own box, so the stream cannot pan sideways", async () => {
    groupResult = { data: group, error: null, refetch: refetchGroup };
    postsResult = { ...noPosts, data: { pages: [{ items: [{ id: 7, createdAt: "2026-09-01T10:00:00Z" }] }] }, isLoading: false, isError: false };
    await renderChannel();
    const stream = screen.getByTestId("post-card").closest("[data-popover-bounds]")!;
    expect(stream.className).toContain(CODE_BLOCKS);
  });
});

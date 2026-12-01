import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider, useQuery } from "@tanstack/react-query";
import type { components, EntityId, PostCard as V1PostCard } from "@theta/api-client";
import { PostCard } from "../PostCard";

/**
 * AN EVENT'S CARD IN THE FEED (OSO-1209). `PostCard` hands a post that
 * carries `event` to `EventFeedCard`: who created it, the event as a link to
 * its page, and the event page's own RSVP button. No comment box and no
 * reactions.
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

const requests: { method: string; body: unknown }[] = [];
const server = setupServer(
  http.put("/api/v1/events/:id/rsvp", async ({ request }) => {
    const body = (await request.json()) as { status: string };
    requests.push({ method: "PUT", body });
    return HttpResponse.json({
      data: {
        rsvpSummary: { goingCount: body.status === "going" ? 4 : 3, interestedCount: 0, notGoingCount: 0 },
        myRsvp: body.status,
      },
      meta: { requestId: "t" },
    });
  }),
  http.delete("/api/v1/events/:id/rsvp", () => {
    requests.push({ method: "DELETE", body: null });
    return HttpResponse.json({
      data: { rsvpSummary: { goingCount: 3, interestedCount: 0, notGoingCount: 0 }, myRsvp: null },
      meta: { requestId: "t" },
    });
  }),
);
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  requests.length = 0;
});
afterAll(() => server.close());

type FeedEvent = components["schemas"]["FeedEvent"];
const inAWeek = new Date(Date.now() + 7 * 86_400_000).toISOString();

function makeEvent(overrides: Partial<FeedEvent> = {}): FeedEvent {
  return {
    id: 77 as EntityId<"event">,
    title: "Fællesspisning",
    startsAt: inAWeek,
    endsAt: null,
    location: "Klubhuset",
    coverUrl: null,
    inviteOnly: false,
    series: null,
    rsvpSummary: { goingCount: 3, interestedCount: 0, notGoingCount: 0 },
    myRsvp: null,
    can: { rsvp: true, rsvpGoing: true },
    ...overrides,
  };
}

function makeCardPost(event: FeedEvent): V1PostCard {
  return {
    id: 5,
    group: { id: 1, name: "Haveforeningen", slug: "have" },
    author: { id: 10, name: "Anna", avatar: { small: "", medium: "", large: "" } },
    authorAffiliation: null,
    isAnonymous: false,
    anonymousAuthorRef: null,
    title: null,
    bodyHtml: "<p>Ny begivenhed</p>",
    excerpt: "Ny begivenhed",
    attachments: [],
    polls: [],
    event,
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
    can: {
      edit: false, delete: false, hide: false, unhide: false, react: false, comment: false,
      flag: false, pin: false, unpin: false, makePublic: false, makePrivate: false, addToDocuments: false,
      removalNotifiesAuthor: false,
    },
    permalink: "/grupper/have/opslag/5",
  } as unknown as V1PostCard;
}
/**
 * The card as a feed draws it: out of a `["v1", …]` query, which is where
 * `applyRsvpToCards` writes the answer — not out of a prop the test holds.
 */
const CARD_KEY = ["v1", "home-feed", "newest"];
function CachedCard({ showGroup, variant }: { showGroup?: boolean; variant?: "feed" | "detail" }) {
  const { data } = useQuery<{ pages: { items: V1PostCard[] }[] }>({
    queryKey: CARD_KEY,
    queryFn: () => new Promise(() => {}),
    staleTime: Infinity,
  });
  const post = data?.pages[0]?.items[0];
  return post ? <PostCard post={post} showGroup={showGroup} variant={variant} /> : null;
}

function renderCard(
  event: FeedEvent,
  { showGroup = false, variant }: { showGroup?: boolean; variant?: "feed" | "detail" } = {},
) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  qc.setQueryData(CARD_KEY, { pages: [{ items: [makeCardPost(event)] }] });
  const view = render(
    <QueryClientProvider client={qc}>
      <CachedCard showGroup={showGroup} variant={variant} />
    </QueryClientProvider>,
  );
  /** What the feed's next poll would bring: the server's own copy of the event. */
  const serverSays = (next: FeedEvent) =>
    act(() => qc.setQueryData(CARD_KEY, { pages: [{ items: [makeCardPost(next)] }] }));
  return { ...view, qc, serverSays };
}

/**
 * The RSVP button by its face, the text it shows. Every face sits in the DOM
 * to hold the button's size (`EventRsvpButton`), the hidden ones `aria-hidden`.
 */
const trigger = (face: string) => screen.getByText(face, { ignore: '[aria-hidden="true"]' }).closest("button")!;

describe("EventFeedCard", () => {
  it("names the creator and links the event, with no post parts", () => {
    renderCard(makeEvent());
    expect(screen.getByText("Anna")).toBeTruthy();
    expect(screen.getByText(/har oprettet en begivenhed/)).toBeTruthy();
    const link = screen.getByRole("link", { name: /Fællesspisning/ });
    expect(link.getAttribute("href")).toBe("/begivenheder/77");
    expect(screen.getByText("Klubhuset")).toBeTruthy();
    // The stored fallback body is for apps without the card, never shown here.
    expect(screen.queryByText("Ny begivenhed")).toBeNull();
    expect(screen.queryByRole("textbox")).toBeNull();
  });

  it("heads the card with the group tab, as a post's (OSO-1236)", () => {
    renderCard(makeEvent(), { showGroup: true });
    const tab = screen.getByRole("link", { name: "Haveforeningen" });
    expect(tab.getAttribute("href")).toBe("/grupper/have");
    expect(tab.closest("article")?.firstElementChild).toBe(tab);
  });

  it("heads the card with the same tab on the post's own page (OSO-774)", () => {
    renderCard(makeEvent(), { showGroup: true, variant: "detail" });
    const tab = screen.getByRole("link", { name: "Haveforeningen" });
    expect(tab.closest("article")?.firstElementChild).toBe(tab);
  });

  /**
   * THE EVENT PAGE'S OWN CONTROL (OSO-1236): one "Tilmeld / Interesseret" button with the
   * Deltager / Interesseret / Kan ikke menu, not a pair of its own.
   */
  it("answers through the event page's button, then withdraws on picking the answer again", async () => {
    renderCard(makeEvent());
    fireEvent.click(trigger("Tilmeld / Interesseret"));
    fireEvent.click(screen.getByRole("button", { name: "Deltager" }));
    await waitFor(() => expect(trigger("Deltager")).toBeTruthy());
    expect(requests).toEqual([{ method: "PUT", body: { status: "going" } }]);
    // The response's counts, before the feed's next poll (`applyRsvpToCards`).
    expect(screen.getByText(/4 deltager/)).toBeTruthy();

    fireEvent.click(trigger("Deltager"));
    fireEvent.click(screen.getByRole("button", { name: /Deltager\s*\(fjern\)/ }));
    await waitFor(() => expect(trigger("Tilmeld / Interesseret")).toBeTruthy());
    expect(requests[1]).toEqual({ method: "DELETE", body: null });
  });

  it("offers no answer once the event has started, or to a viewer who may not answer", () => {
    const { unmount } = renderCard(makeEvent({ startsAt: new Date(Date.now() - 60_000).toISOString() }));
    expect(screen.queryByText("Tilmeld / Interesseret")).toBeNull();
    unmount();
    renderCard(makeEvent({ can: { rsvp: false, rsvpGoing: false } }));
    expect(screen.queryByText("Tilmeld / Interesseret")).toBeNull();
  });

  it("keeps Interesseret on a full event and disables Deltager", () => {
    renderCard(makeEvent({ can: { rsvp: true, rsvpGoing: false } }));
    fireEvent.click(trigger("Tilmeld / Interesseret"));
    expect((screen.getByRole("button", { name: /^Deltager/ }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole("button", { name: "Interesseret" }) as HTMLButtonElement).disabled).toBe(false);
  });

  it("follows the server after answering — a withdrawal on the event page reaches the card", async () => {
    const { serverSays } = renderCard(makeEvent());
    fireEvent.click(trigger("Tilmeld / Interesseret"));
    fireEvent.click(screen.getByRole("button", { name: "Deltager" }));
    // Settled: the response's counts are in the card's cache, not only in flight.
    await screen.findByText(/4 deltager/);
    expect(trigger("Deltager")).toBeTruthy();

    // Withdrawn elsewhere; the feed's poll brings the event back unanswered.
    serverSays(makeEvent({ myRsvp: null }));
    await waitFor(() => expect(trigger("Tilmeld / Interesseret")).toBeTruthy());
  });

  it("says the event is full on a 409 and re-reads the feed", async () => {
    server.use(
      http.put("/api/v1/events/:id/rsvp", () =>
        HttpResponse.json(
          { error: { code: "eventAtCapacity", message: "Fuldt booket", fields: null, retryAfter: null }, meta: { requestId: "t" } },
          { status: 409 },
        ),
      ),
    );
    const { qc } = renderCard(makeEvent());
    fireEvent.click(trigger("Tilmeld / Interesseret"));
    fireEvent.click(screen.getByRole("button", { name: "Deltager" }));
    expect((await screen.findByRole("alert")).textContent).toBe("Begivenheden er fuldt booket.");
    expect(qc.getQueryState(CARD_KEY)?.isInvalidated).toBe(true);
  });

  it("shows a refusal inside the card, not floating over the next one", async () => {
    server.use(
      http.put("/api/v1/events/:id/rsvp", () =>
        HttpResponse.json(
          { error: { code: "eventAtCapacity", message: "Fuldt booket", fields: null, retryAfter: null }, meta: { requestId: "t" } },
          { status: 409 },
        ),
      ),
    );
    renderCard(makeEvent());
    fireEvent.click(trigger("Tilmeld / Interesseret"));
    fireEvent.click(screen.getByRole("button", { name: "Deltager" }));
    expect((await screen.findByRole("alert")).className).not.toContain("absolute");
  });
});

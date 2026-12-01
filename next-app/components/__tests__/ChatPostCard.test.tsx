import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { PostCard as V1PostCard } from "@theta/api-client";
import { ChatPostCard } from "../ChatPostCard";

/**
 * A POST'S CARD IN ITS GROUP'S CHAT (OSO-1612): a window onto the post. What
 * it shows and what its controls do are the post's, never the message's.
 */

const push = vi.hoisted(() => vi.fn());
const markRead = vi.hoisted(() => vi.fn());
vi.mock("@/lib/hooks/usePostReads", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hooks/usePostReads")>()),
  markRead,
}));
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

const server = setupServer();
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  push.mockClear();
  markRead.mockClear();
});
afterAll(() => server.close());

function makePost(overrides: Partial<V1PostCard> = {}): V1PostCard {
  return {
    id: 9,
    group: { id: 1, name: "Fælleshaven", slug: "haven" },
    author: { id: 10, name: "Peter", avatar: { small: "", medium: "", large: "" } },
    authorAffiliation: null,
    isAnonymous: false,
    anonymousAuthorRef: null,
    title: null,
    bodyHtml: "<p>Arbejdsdag i haven på lørdag</p>",
    excerpt: "Arbejdsdag i haven på lørdag",
    attachments: [],
    polls: [],
    createdAt: new Date().toISOString(),
    publishedAt: new Date().toISOString(),
    bumpedAt: new Date().toISOString(),
    editedAt: null,
    replyCount: 3,
    reactions: { counts: [{ emoji: "❤️", count: 2, url: null, mine: false }], mine: null },
    comments: [],
    isPinned: false,
    isPublic: false,
    isBookmarked: false,
    viewerLastSeenAt: null,
    unreadCommentCount: 0,
    topLevelCommentCount: 3,
    isHidden: false,
    broadcast: null,
    can: {
      edit: false, delete: false, hide: false, unhide: false, react: true, comment: true,
      flag: true, pin: false, unpin: false, makePublic: false, makePrivate: false, addToDocuments: false,
      removalNotifiesAuthor: false,
    },
    permalink: "/grupper/haven/opslag/9",
    ...overrides,
  } as unknown as V1PostCard;
}

function renderCard(post: V1PostCard) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <ChatPostCard post={post} />
    </QueryClientProvider>,
  );
}

describe("a post's card in the chat", () => {
  it("says the post has a poll, and how many have voted", () => {
    renderCard(makePost({ polls: [{ voterCount: 3 }] as unknown as V1PostCard["polls"] }));
    const card = screen.getByRole("article", { name: "Opslag af Peter" });
    expect(within(card).getByText("Afstemning")).toBeInTheDocument();
    expect(within(card).getByText("· 3 stemmer")).toBeInTheDocument();
  });

  it("is an article named for the post, with who, the words and a link to the post", () => {
    renderCard(makePost());

    const card = screen.getByRole("article", { name: "Opslag af Peter" });
    expect(within(card).getByText("Peter")).toBeInTheDocument();
    expect(within(card).getByText("Nyt opslag i gruppen")).toBeInTheDocument();
    const words = within(card).getByText("Arbejdsdag i haven på lørdag");
    expect(words.closest("a")).toHaveAttribute("href", "/grupper/haven/opslag/9");
    // About three lines of it, whatever its length.
    expect(words.className).toContain("line-clamp-3");
  });

  it("shows the post's first picture", () => {
    const image = {
      id: 1, uploadId: 1, kind: "image", position: 0, status: "ready", url: "/u/full.jpg",
      renditions: { grid: "/u/grid.jpg" }, altText: "Bedene i maj",
    };
    renderCard(makePost({ attachments: [image, { ...image, id: 2, url: "/u/second.jpg", renditions: null }] as unknown as V1PostCard["attachments"] }));

    const pictures = screen.getAllByRole("img", { name: "Bedene i maj" });
    expect(pictures).toHaveLength(1);
    expect(pictures[0]).toHaveAttribute("src", "/u/grid.jpg");
  });

  it("names nobody on an anonymous post", () => {
    renderCard(makePost({ isAnonymous: true, author: null }));

    expect(screen.getByRole("article", { name: "Opslag af Anonym" })).toBeInTheDocument();
    expect(screen.queryByText("Peter")).toBeNull();
  });

  it("Kommenter says how many, and opens the post with the comment field focused", () => {
    renderCard(makePost());

    const comment = screen.getByRole("link", { name: "Kommenter · 3" });
    expect(comment).toHaveAttribute("href", "/grupper/haven/opslag/9?fokus=1");
  });

  it("says unread comments in words beside the dot, and only when there are some", () => {
    const { unmount } = renderCard(makePost({ unreadCommentCount: 2 }));
    // Part of the link's own name, so it is read out with it.
    expect(screen.getByRole("link", { name: /Kommenter · 3/ })).toHaveAccessibleName(/2 nye kommentarer$/);
    unmount();

    renderCard(makePost());
    expect(screen.queryByText(/nye? kommentar/)).toBeNull();
  });

  it("shows the post's reactions, and a reaction on the card is written to the post", async () => {
    const writes: string[] = [];
    server.use(
      http.all("*/api/v1/posts/9/reaction", async ({ request }) => {
        writes.push(`${request.method} ${JSON.stringify(await request.json().catch(() => null))}`);
        return HttpResponse.json({
          data: { postId: 9, reactions: { counts: [{ emoji: "❤️", count: 3, url: null, mine: true }], mine: "❤️" } },
          meta: { requestId: "t" },
        });
      }),
    );
    renderCard(makePost());

    const pill = screen.getByRole("button", { name: /❤️/ });
    expect(pill).toHaveTextContent("2");
    // A pill's double click adds yours (a single one lists who reacted).
    fireEvent.click(pill, { detail: 1 });
    fireEvent.click(pill, { detail: 2 });

    await waitFor(() => expect(writes).toHaveLength(1));
    expect(writes[0]).toContain("PUT");
    expect(writes[0]).toContain("❤️");
  });

  it("has a menu with react, comment and copy link, and nothing that acts on the message", () => {
    renderCard(makePost());

    fireEvent.click(screen.getByRole("button", { name: "Handlinger for opslag fra Peter" }));

    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Reagér", "Kommenter", "Kopiér link"]);
    fireEvent.click(screen.getByRole("menuitem", { name: "Kommenter" }));
    expect(push).toHaveBeenCalledWith("/grupper/haven/opslag/9?fokus=1");
  });

  // The newest card sits at the bottom of the thread, where the menu would open below the fold.
  it("brings its open menu into the thread's view", () => {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      const box = (top: number, bottom: number) => ({ top, bottom, left: 0, right: 300, width: 300, height: bottom - top }) as DOMRect;
      if (this.hasAttribute("data-popover-bounds")) return box(0, 500);
      if (this.getAttribute("role") === "menu") return box(480, 580);
      return box(450, 480);
    };
    try {
      const qc = new QueryClient();
      render(
        <QueryClientProvider client={qc}>
          <div data-popover-bounds="">
            <ChatPostCard post={makePost()} />
          </div>
        </QueryClientProvider>,
      );
      fireEvent.click(screen.getByRole("button", { name: /^Handlinger for opslag fra / }));
      expect(document.querySelector<HTMLElement>("[data-popover-bounds]")!.scrollTop).toBe(80);
    } finally {
      Element.prototype.getBoundingClientRect = original;
    }
  });

  it("a double tap on the card opens the reaction bar instead of the post", async () => {
    renderCard(makePost());

    const words = screen.getByText("Arbejdsdag i haven på lørdag");
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(words, { pointerType: "touch" });
      fireEvent.click(words);
    }

    expect(await screen.findByLabelText("Vis alle emojis")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 400));
    expect(push).not.toHaveBeenCalled();
  });

  it("a click on the card opens the post", () => {
    renderCard(makePost());

    fireEvent.click(screen.getByText("Arbejdsdag i haven på lørdag"));

    expect(push).toHaveBeenCalledWith("/grupper/haven/opslag/9");
  });

  it("offers no reaction where the reader may not react", () => {
    renderCard(makePost({ can: { ...makePost().can, react: false } }));

    expect(screen.queryByRole("button", { name: "Reagér" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Handlinger for opslag fra / }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Kommenter", "Kopiér link"]);
  });
});

describe("an event's card in the chat", () => {
  const eventPost = () => {
    const event = {
      id: 77,
      title: "Fællesspisning",
      startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      endsAt: null,
      location: "Klubhuset",
      coverUrl: null,
      inviteOnly: false,
      series: null,
      rsvpSummary: { goingCount: 3, interestedCount: 0, notGoingCount: 0 },
      myRsvp: null,
      can: { rsvp: true, rsvpGoing: true },
    };
    return makePost({ event, permalink: "/begivenheder/77" } as unknown as Partial<V1PostCard>);
  };

  it("is the event under one small line: when, where and who is coming; the answer is given on its page", () => {
    renderCard(eventPost());

    const card = screen.getByRole("article", { name: "Fællesspisning" });
    expect(within(card).getByText("Klubhuset")).toBeInTheDocument();
    expect(within(card).getByText(/^3 deltager/)).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Fællesspisning/ })).toHaveAttribute("href", "/begivenheder/77");
    expect(within(card).getByText(/^Ny begivenhed i gruppen/)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /Tilmeld/ })).toBeNull();
    // No reactions or comments of its own: the event page has them.
    expect(within(card).queryByRole("link", { name: /Kommenter/ })).toBeNull();
  });

  it("has a menu with Kopiér link alone", () => {
    renderCard(eventPost());

    fireEvent.click(screen.getByRole("button", { name: "Handlinger for denne begivenhed" }));

    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Kopiér link"]);
  });

  // The server moves the chat's read marker past a card when its POST is seen; the event page marks none.
  it("marks the card's post seen when the reader opens the event from it", () => {
    const post = eventPost();
    renderCard(post);

    fireEvent.click(screen.getByRole("link", { name: /Fællesspisning/ }));

    expect(markRead).toHaveBeenCalledWith(9, post.createdAt, true, expect.anything());
  });

  it("a double tap on the card opens the reaction bar instead of the post", async () => {
    renderCard(makePost());

    const words = screen.getByText("Arbejdsdag i haven på lørdag");
    for (let i = 0; i < 2; i++) {
      fireEvent.pointerDown(words, { pointerType: "touch" });
      fireEvent.click(words);
    }

    expect(await screen.findByLabelText("Vis alle emojis")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 400));
    expect(push).not.toHaveBeenCalled();
  });

  it("a click on the card opens the post", () => {
    renderCard(makePost());

    fireEvent.click(screen.getByText("Arbejdsdag i haven på lørdag"));

    expect(push).toHaveBeenCalledWith("/grupper/haven/opslag/9");
  });

  it("offers no reaction where the reader may not react", () => {
    renderCard(makePost({ can: { ...makePost().can, react: false } }));

    expect(screen.queryByRole("button", { name: "Reagér" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Handlinger for opslag fra / }));
    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Kommenter", "Kopiér link"]);
  });
});

describe("an event's card in the chat", () => {
  const eventPost = () => {
    const event = {
      id: 77,
      title: "Fællesspisning",
      startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
      endsAt: null,
      location: "Klubhuset",
      coverUrl: null,
      inviteOnly: false,
      series: null,
      rsvpSummary: { goingCount: 3, interestedCount: 0, notGoingCount: 0 },
      myRsvp: null,
      can: { rsvp: true, rsvpGoing: true },
    };
    return makePost({ event, permalink: "/begivenheder/77" } as unknown as Partial<V1PostCard>);
  };

  it("is the event under one small line: when, where and who is coming; the answer is given on its page", () => {
    renderCard(eventPost());

    const card = screen.getByRole("article", { name: "Fællesspisning" });
    expect(within(card).getByText("Klubhuset")).toBeInTheDocument();
    expect(within(card).getByText(/^3 deltager/)).toBeInTheDocument();
    expect(within(card).getByRole("link", { name: /Fællesspisning/ })).toHaveAttribute("href", "/begivenheder/77");
    expect(within(card).getByText(/^Ny begivenhed i gruppen/)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /Tilmeld/ })).toBeNull();
    // No reactions or comments of its own: the event page has them.
    expect(within(card).queryByRole("link", { name: /Kommenter/ })).toBeNull();
  });

  it("has a menu with Kopiér link alone", () => {
    renderCard(eventPost());

    fireEvent.click(screen.getByRole("button", { name: "Handlinger for denne begivenhed" }));

    expect(screen.getAllByRole("menuitem").map((item) => item.textContent)).toEqual(["Kopiér link"]);
  });

  // The server moves the chat's read marker past a card when its POST is seen; the event page marks none.
  it("marks the card's post seen when the reader opens the event from it", () => {
    const post = eventPost();
    renderCard(post);

    fireEvent.click(screen.getByRole("link", { name: /Fællesspisning/ }));

    expect(markRead).toHaveBeenCalledWith(9, post.createdAt, true, expect.anything());
  });
});

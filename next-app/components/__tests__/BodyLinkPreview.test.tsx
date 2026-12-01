import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { render, screen, within } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider, focusManager } from "@tanstack/react-query";
import { BodyLinkPreview } from "../BodyLinkPreview";

/**
 * A POST OR EVENT LINK PASTED IN A CHAT (OSO-1612) becomes the live card the
 * group chat draws for a new post, when the reader may see it. Everywhere
 * else, and for a reader who may not, the link is what it was.
 */

vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

const meta = { requestId: "t" };
const postPreview = {
  url: "https://theta.test/opslag/9",
  kind: "post",
  id: 9,
  excerpt: "Arbejdsdag i haven",
  author: { id: 10, name: "Peter", avatar: { small: "", medium: "", large: "" } },
  authorName: "Peter",
  isAnonymous: false,
  groupName: "Fælleshaven",
  groupSlug: "haven",
  imageUrl: null,
  createdAt: new Date().toISOString(),
  isPublic: false,
};
const post = {
  id: 9,
  group: { id: 1, name: "Fælleshaven", slug: "haven" },
  author: postPreview.author,
  isAnonymous: false,
  title: null,
  bodyHtml: "<p>Arbejdsdag i haven</p>",
  excerpt: "Arbejdsdag i haven",
  attachments: [],
  polls: [],
  createdAt: postPreview.createdAt,
  publishedAt: postPreview.createdAt,
  reactions: { counts: [{ emoji: "❤️", count: 2, url: null, mine: false }], mine: null },
  unreadCommentCount: 0,
  topLevelCommentCount: 4,
  replyCount: 4,
  can: { react: true, comment: true },
  permalink: "/grupper/haven/opslag/9",
};
const eventPreview = {
  url: "https://theta.test/begivenheder/77",
  kind: "event",
  id: 77,
  title: "Fællesspisning",
  startsAt: new Date(Date.now() + 7 * 86_400_000).toISOString(),
  location: "Klubhuset",
  imageUrl: null,
};
const event = {
  id: 77,
  title: "Fællesspisning",
  startsAt: eventPreview.startsAt,
  endsAt: null,
  location: "Klubhuset",
  coverUrl: null,
  inviteOnly: false,
  series: null,
  rsvpSummary: { goingCount: 3, interestedCount: 0, notGoingCount: 0 },
  myRsvp: null,
  createdAt: new Date().toISOString(),
  createdBy: { id: 10, name: "Peter", avatar: { small: "", medium: "", large: "" } },
  can: { rsvp: true, rsvpGoing: true },
};

const reads: string[] = [];
const server = setupServer();
beforeAll(() => server.listen());
afterEach(() => {
  server.resetHandlers();
  reads.length = 0;
});
afterAll(() => server.close());

function serve(preview: unknown) {
  server.use(
    http.get("*/api/v1/link-previews", () => HttpResponse.json({ data: preview, meta })),
    http.get("*/api/v1/posts/9", () => {
      reads.push("post");
      return HttpResponse.json({ data: post, meta });
    }),
    http.get("*/api/v1/events/77", () => {
      reads.push("event");
      return HttpResponse.json({ data: event, meta });
    }),
  );
}

function renderPreview(url: string, chat?: "inline" | "joined" | "below") {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <BodyLinkPreview url={url} gapClass="" chat={chat} />
    </QueryClientProvider>,
  );
}

describe("a post link in a chat message", () => {
  it("becomes the post's live card: its reactions and its Kommenter", async () => {
    serve(postPreview);
    renderPreview(postPreview.url, "below");

    const card = await screen.findByRole("article", { name: "Opslag af Peter" });
    expect(within(card).getByRole("button", { name: /❤️/ })).toHaveTextContent("2");
    expect(within(card).getByRole("link", { name: "Kommenter · 4" })).toHaveAttribute("href", "/grupper/haven/opslag/9?fokus=1");
    // In any chat, so it says which group the post is in.
    expect(within(card).getByText("Fælleshaven")).toBeInTheDocument();
  });

  it("stays the static card outside a chat, and reads no post for it", async () => {
    serve(postPreview);
    renderPreview(postPreview.url);

    expect(await screen.findByText("Arbejdsdag i haven")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.queryByRole("article")).toBeNull();
    expect(reads).toEqual([]);
  });

  it("draws nothing for a reader who may not see the post, as before", async () => {
    server.use(
      http.get("*/api/v1/link-previews", () =>
        HttpResponse.json({ error: { code: "notFound", message: "Findes ikke" }, meta }, { status: 404 }),
      ),
    );
    const { container } = renderPreview(postPreview.url, "below");

    await new Promise((r) => setTimeout(r, 100));
    expect(container).toBeEmptyDOMElement();
    expect(reads).toEqual([]);
  });

  it("keeps the static card when the post itself cannot be read", async () => {
    serve(postPreview);
    server.use(http.get("*/api/v1/posts/9", () => HttpResponse.json({ error: { code: "notFound", message: "Findes ikke" }, meta }, { status: 404 })));
    renderPreview(postPreview.url, "below");

    expect(await screen.findByText("Arbejdsdag i haven")).toBeInTheDocument();
    await new Promise((r) => setTimeout(r, 100));
    expect(screen.queryByRole("article")).toBeNull();
  });
});

describe("an event link in a chat message", () => {
  it("becomes the event's card, under who made it", async () => {
    serve(eventPreview);
    renderPreview(eventPreview.url, "below");

    const card = await screen.findByRole("article", { name: "Fællesspisning" });
    expect(within(card).getByText(/^Peter har oprettet en begivenhed/)).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: /Tilmeld/ })).toBeNull();
  });

  it("is read once: a window coming back into focus asks for no event again", async () => {
    serve(eventPreview);
    renderPreview(eventPreview.url, "below");
    await screen.findByRole("article", { name: "Fællesspisning" });
    expect(reads).toEqual(["event"]);

    // Past the default minute of freshness, a focus would read it again.
    const realNow = Date.now;
    Date.now = () => realNow() + 5 * 60_000;
    try {
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await new Promise((r) => setTimeout(r, 100));
    } finally {
      Date.now = realNow;
      focusManager.setFocused(undefined);
    }
    expect(reads).toEqual(["event"]);
  });
});

// A bubble's joined shape clips its pieces, and a live card opens a menu and
// an answer list past its own edge: it is a block of its own under the bubble.
describe("where a chat bubble draws the link's card", () => {
  it("leaves a post or event link out of the joined shape, and draws only those below it", async () => {
    serve(postPreview);
    const joined = renderPreview(postPreview.url, "joined");
    await new Promise((r) => setTimeout(r, 100));
    expect(joined.container).toBeEmptyDOMElement();
    joined.unmount();

    const external = { url: "https://example.org/a", kind: "external", title: "En artikel", description: null, imageUrl: null, siteName: "example.org" };
    serve(external);
    const below = renderPreview(external.url, "below");
    await new Promise((r) => setTimeout(r, 100));
    expect(below.container).toBeEmptyDOMElement();
    below.unmount();

    renderPreview(external.url, "joined");
    expect(await screen.findByText("En artikel")).toBeInTheDocument();
  });
});

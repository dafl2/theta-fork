import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import type { ReactNode } from "react";
import { EmojiReactionPicker } from "../EmojiReactionPicker";
import { DrawerHost } from "../ui/Drawer";

/** The envelope every v1 response is wrapped in (§1.2). */
function envelope(data: unknown, page?: unknown) {
  return { data, ...(page ? { page } : {}), meta: { requestId: "test" } };
}

function collection(data: unknown[]) {
  return envelope(data, { nextCursor: null, prevCursor: null, hasMore: false, limit: 20 });
}

function user(id: number, name: string) {
  return { id, name, avatar: { small: "/a/s.png", medium: "/a/m.png", large: "/a/l.png" } };
}

function emoji(id: number, shortcode: string, url: string) {
  return {
    id,
    shortcode,
    url,
    uploadId: id,
    createdBy: user(2, "Anna"),
    createdAt: "2026-01-01T00:00:00Z",
    can: { delete: false },
  };
}

// A 3-person group DM: the viewer plus two others. Group A is shared by both
// others; group B only by one of them. Only group A's emoji should surface —
// group B is a group the second other participant is in but the first isn't,
// so it must not leak into a room that includes someone outside it.
//
// The shared groups come off the CONVERSATION document: `/details` is folded
// into it (§2.14), and the roster now includes the viewer with `isSelf`.
const server = setupServer(
  http.get("/api/v1/conversations/1", () =>
    HttpResponse.json(
      envelope({
        id: 1,
        isGroup: true,
        createdBy: null,
        participants: [
          { user: user(1, "Mig"), isSelf: true },
          { user: user(2, "Anna"), isSelf: false },
          { user: user(3, "Bo"), isSelf: false },
        ],
        participantCount: 3,
        lastMessageAt: "2026-01-01T10:00:00Z",
        lastMessage: null,
        sharedGroups: [
          {
            group: { id: 10, slug: "group-a", name: "Group A (shared by everyone)" },
            members: [
              { user: user(2, "Anna"), joinedAt: null },
              { user: user(3, "Bo"), joinedAt: null },
            ],
          },
          {
            group: { id: 20, slug: "group-b", name: "Group B (only Bo)" },
            members: [{ user: user(3, "Bo"), joinedAt: null }],
          },
        ],
        state: "accepted",
        isRequest: false,
        muted: false,
        unreadCount: 0,
        lastReadMessageId: null,
        can: {
          reply: true,
          accept: true,
          decline: true,
          leave: true,
          mute: true,
          markRead: true,
          addParticipants: false,
          rename: false,
          report: true,
        },
      })
    )
  ),
  http.get("/api/v1/groups/10/emojis", () =>
    HttpResponse.json(collection([emoji(100, "shared_emoji", "/shared.png")]))
  ),
  http.get("/api/v1/groups/20/emojis", () =>
    HttpResponse.json(collection([emoji(200, "not_shared_emoji", "/not-shared.png")]))
  ),
  http.get("/api/v1/me/emoji-frequencies", () => HttpResponse.json(collection([])))
);

beforeAll(() => server.listen());
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
  });
  return (
    <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
  );
}

/**
 * PLACEMENT (OSO-560).
 *
 * jsdom has no layout — every rect is zero — so the two boxes the decision is
 * made from are stubbed and the DECISION is asserted: which side the popover
 * opens on, how far it is shifted sideways, and how tall its grid may be.
 *
 * The trigger's own box is the picker's outer `relative` wrapper (the element
 * it holds a ref to); the bounding box is whatever ancestor carries
 * `data-popover-bounds`. A test that renders no such ancestor is the feed
 * case, where the window is still the only bound.
 */
interface Box {
  top: number;
  height: number;
  left: number;
  width: number;
}

function domRect(box: Box): DOMRect {
  return {
    top: box.top,
    bottom: box.top + box.height,
    left: box.left,
    right: box.left + box.width,
    width: box.width,
    height: box.height,
    x: box.left,
    y: box.top,
    toJSON: () => ({}),
  } as DOMRect;
}

function stubLayout(anchor: Box, bounds: Box) {
  const original = Element.prototype.getBoundingClientRect;
  Element.prototype.getBoundingClientRect = function (this: Element) {
    if (this.hasAttribute("data-popover-bounds")) return domRect(bounds);
    if (this.className === "relative") return domRect(anchor);
    return original.call(this);
  };
  return () => {
    Element.prototype.getBoundingClientRect = original;
  };
}

/** The popover shell — the box that carries the side and the offset. */
function popover() {
  return screen.getByLabelText("Vis alle emojis").closest(".z-50")!;
}

describe("EmojiReactionPicker (placement)", () => {
  // A chat-dock message list: 400px tall, starting 100px down the window.
  const DOCK: Box = { top: 100, height: 400, left: 40, width: 460 };
  // A message near the top of it. There is room above in the WINDOW (130px)
  // but not in the dock (18px) — the whole bug.
  const NEAR_TOP: Box = { top: 130, height: 30, left: 300, width: 30 };

  function open(bounded: boolean) {
    const picker = (
      <EmojiReactionPicker onSelect={() => {}} conversationId={1}>
        <button type="button">React</button>
      </EmojiReactionPicker>
    );
    render(bounded ? <div data-popover-bounds="">{picker}</div> : picker, { wrapper });
    fireEvent.click(screen.getByText("React"));
  }

  it("opens downward when the container has no room above, though the window does", async () => {
    const restore = stubLayout(NEAR_TOP, DOCK);
    try {
      open(true);
      await waitFor(() => expect(popover().className).toContain("top-full"));
      expect(popover().className).not.toContain("bottom-full");
    } finally {
      restore();
    }
  });

  it("still opens upward on the same anchor when nothing bounds it", async () => {
    const restore = stubLayout(NEAR_TOP, DOCK);
    try {
      open(false);
      await waitFor(() => expect(popover().className).toContain("bottom-full"));
    } finally {
      restore();
    }
  });

  it("shifts sideways off the container's edge, not the window's", async () => {
    // Centred on this trigger the 240px quick bar would start at x=-55; the
    // dock's own left edge is 40, so it is pushed 103px right. Clamped
    // against the window it would only have moved 63px — and been clipped.
    const restore = stubLayout({ top: 300, height: 30, left: 50, width: 30 }, DOCK);
    try {
      open(true);
      await waitFor(() =>
        expect(popover().getAttribute("style")).toContain("103px")
      );
    } finally {
      restore();
    }
  });

  /**
   * OSO-1526 widened the panel to 320px. Three chat docks side by side are
   * ~317px each, so the panel takes the width the box has, and is placed by
   * that same width, rather than drawn at 320 past the box's edge.
   */
  it("draws the expanded panel no wider than the container", async () => {
    const restore = stubLayout(
      { top: 420, height: 30, left: 150, width: 30 },
      { top: 100, height: 600, left: 0, width: 315 }
    );
    try {
      open(true);
      await waitFor(() => expect(popover().getAttribute("style")).toContain("width: 240px"));
      fireEvent.click(screen.getByLabelText("Vis alle emojis"));
      // 315 less the 8px margin on each side.
      await waitFor(() =>
        expect(screen.getByPlaceholderText("Søg emoji...").closest(".z-50")!.getAttribute("style")).toContain("width: 299px")
      );
    } finally {
      restore();
    }
  });

  it("shrinks the emoji grid to the room the container actually has", async () => {
    const restore = stubLayout(
      { top: 420, height: 30, left: 300, width: 30 },
      { top: 100, height: 600, left: 40, width: 460 }
    );
    try {
      open(true);
      fireEvent.click(await screen.findByLabelText("Vis alle emojis"));
      const grid = screen.getByPlaceholderText("Søg emoji...").closest(".z-50")!
        .querySelector<HTMLElement>(".overflow-y-auto")!;
      // 52px less than before the name bar came under it.
      await waitFor(() => expect(grid.style.height).toBe("114px"));
    } finally {
      restore();
    }
  });

  it("keeps the full grid height where nothing is in the way", async () => {
    const restore = stubLayout(
      { top: 500, height: 30, left: 300, width: 30 },
      { top: 100, height: 600, left: 40, width: 460 }
    );
    try {
      open(false);
      fireEvent.click(await screen.findByLabelText("Vis alle emojis"));
      const grid = screen.getByPlaceholderText("Søg emoji...").closest(".z-50")!
        .querySelector<HTMLElement>(".overflow-y-auto")!;
      await waitFor(() => expect(grid.style.height).toBe("244px"));
    } finally {
      restore();
    }
  });
});

describe("EmojiReactionPicker (DM mode)", () => {
  it("only shows custom emoji from groups every participant shares", async () => {
    render(
      <EmojiReactionPicker onSelect={() => {}} conversationId={1}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));
    // The picker opens collapsed to the quick-reaction bar; expand it to
    // reach the full grid the custom emoji render in.
    fireEvent.click(await screen.findByLabelText("Vis alle emojis"));

    await waitFor(() =>
      expect(screen.getByAltText(":shared_emoji:")).toBeDefined()
    );
    expect(screen.queryByAltText(":not_shared_emoji:")).toBeNull();
  });

  it("offers a group's own chat its group's emoji, though it carries no shared groups (OSO-1016/1029)", async () => {
    server.use(
      http.get("/api/v1/conversations/2", () =>
        HttpResponse.json(
          envelope({
            id: 2,
            isGroup: true,
            group: { id: 20, slug: "group-b", name: "Group B" },
            createdBy: null,
            participants: [{ user: user(1, "Mig"), isSelf: true }, { user: user(2, "Anna"), isSelf: false }],
            participantCount: 300,
            lastMessageAt: "2026-01-01T10:00:00Z",
            lastMessage: null,
            sharedGroups: [],
            state: "accepted",
            isRequest: false,
            muted: false,
            unreadCount: 0,
            lastReadMessageId: null,
            can: {},
          }),
        ),
      ),
    );
    render(
      <EmojiReactionPicker onSelect={() => {}} conversationId={2}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper },
    );
    fireEvent.click(screen.getByText("React"));
    fireEvent.click(await screen.findByLabelText("Vis alle emojis"));
    await waitFor(() => expect(screen.getByAltText(":not_shared_emoji:")).toBeDefined());
  });

  it("names each emoji's source group in the name bar", async () => {
    render(
      <EmojiReactionPicker onSelect={() => {}} conversationId={1}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));
    fireEvent.click(await screen.findByLabelText("Vis alle emojis"));

    fireEvent.pointerOver(await screen.findByAltText(":shared_emoji:"));
    const bar = screen.getByTestId("emoji-name-bar");
    expect(bar).toHaveTextContent(":shared_emoji:");
    expect(bar).toHaveTextContent("Group A (shared by everyone)");
  });
});

describe("EmojiReactionPicker (quick-reaction bar)", () => {
  it("opens collapsed to a quick-reaction row with a + to expand", async () => {
    render(
      <EmojiReactionPicker onSelect={() => {}} conversationId={1}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));

    // The quick bar (default reactions, since /me/emoji-frequencies returns
    // none) is visible immediately...
    await waitFor(() => expect(screen.getByLabelText("Vis alle emojis")).toBeDefined());
    // ...but the full panel (search box) is not, until expanded.
    expect(screen.queryByPlaceholderText("Søg emoji...")).toBeNull();

    fireEvent.click(screen.getByLabelText("Vis alle emojis"));

    await waitFor(() =>
      expect(screen.getByPlaceholderText("Søg emoji...")).toBeDefined()
    );
  });

  it("picking a quick-bar reaction selects it without expanding", async () => {
    const onSelect = vi.fn();
    render(
      <EmojiReactionPicker onSelect={onSelect} conversationId={1}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));
    const likeButton = await screen.findByLabelText("Vis alle emojis");
    // The bar is placeholders until the reader's row is in; then its first
    // button is the 👍 default reaction.
    await screen.findByRole("img", { name: "👍" });
    fireEvent.click(likeButton.parentElement!.querySelector("button")!);

    expect(onSelect).toHaveBeenCalledWith("👍", null);
  });
});

describe("EmojiReactionPicker (startExpanded)", () => {
  it("opens straight on the full panel, and again after closing", async () => {
    render(
      <EmojiReactionPicker onSelect={() => {}} conversationId={1} startExpanded>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));
    await waitFor(() => expect(screen.getByPlaceholderText("Søg emoji...")).toBeDefined());
    expect(screen.queryByLabelText("Vis alle emojis")).toBeNull();

    fireEvent.click(screen.getByText("React"));
    fireEvent.click(screen.getByText("React"));
    await waitFor(() => expect(screen.getByPlaceholderText("Søg emoji...")).toBeDefined());
  });
});

describe("EmojiReactionPicker (closeOnEscape)", () => {
  function renderPicker(closeOnEscape: boolean) {
    render(
      <EmojiReactionPicker onSelect={() => {}} conversationId={1} startExpanded closeOnEscape={closeOnEscape}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );
    fireEvent.click(screen.getByText("React"));
  }

  it("closes on Escape and hands focus back to the trigger", async () => {
    renderPicker(true);
    const search = await screen.findByPlaceholderText("Søg emoji...");
    search.focus();
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByPlaceholderText("Søg emoji...")).toBeNull();
    expect(document.activeElement).toBe(screen.getByText("React"));
  });

  // A pick closes it, and focus goes back to the trigger (Niels, 2026-11-25).
  it("closes after a pick, focus back on the trigger", async () => {
    renderPicker(true);
    await screen.findByPlaceholderText("Søg emoji...");
    const emoji = within(screen.getByTestId("frequent-row")).getAllByRole("button")[0];
    emoji.focus();
    fireEvent.click(emoji);
    expect(screen.queryByPlaceholderText("Søg emoji...")).toBeNull();
    expect(document.activeElement).toBe(screen.getByText("React"));
  });

  // The row may have scrolled away while the picker was open; focusing its
  // trigger on a click elsewhere would scroll the stream back to it.
  it("leaves focus alone when a click outside closes it", async () => {
    renderPicker(true);
    const search = await screen.findByPlaceholderText("Søg emoji...");
    search.focus();
    fireEvent.pointerDown(document.body);
    expect(screen.queryByPlaceholderText("Søg emoji...")).toBeNull();
    expect(document.activeElement).not.toBe(screen.getByText("React"));
  });

  // A click away from the picker only closes it: what is under the pointer is
  // neither pressed nor focused (Thea, 2026-11-23: a comment field took focus).
  it("does not pass a closing click outside on to what is under it", async () => {
    const underneath = vi.fn();
    render(
      <>
        <button type="button" onClick={underneath}>Under</button>
        <EmojiReactionPicker onSelect={() => {}} conversationId={1} startExpanded>
          <button type="button">React</button>
        </EmojiReactionPicker>
      </>,
      { wrapper }
    );
    fireEvent.click(screen.getByText("React"));
    await screen.findByPlaceholderText("Søg emoji...");
    const under = screen.getByText("Under");
    const down = fireEvent.pointerDown(under);
    fireEvent.click(under);
    expect(down).toBe(false); // its default (the focus) was cancelled
    expect(underneath).not.toHaveBeenCalled();
    expect(screen.queryByPlaceholderText("Søg emoji...")).toBeNull();
    fireEvent.click(under);
    expect(underneath).toHaveBeenCalledTimes(1); // only the one click was taken
  });

  // OSO-880: the wiring, end to end — EmojiGrid's own tests hold the keys.
  it("picks the first search result on Enter", async () => {
    const onSelect = vi.fn();
    render(
      <EmojiReactionPicker onSelect={onSelect} conversationId={1} startExpanded>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );
    fireEvent.click(screen.getByText("React"));
    const search = await screen.findByPlaceholderText("Søg emoji...");
    fireEvent.change(search, { target: { value: "pizza" } });
    await screen.findByRole("img", { name: "🍕" });

    fireEvent.keyDown(search, { key: "Enter" });

    expect(onSelect).toHaveBeenCalledWith("🍕", null);
  });

  // The library closes with a pick too, as the bar does (Niels, 2026-11-25).
  it("closes the library after a pick on a computer", async () => {
    const onSelect = vi.fn();
    render(
      <EmojiReactionPicker onSelect={onSelect} groupId={1}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );
    fireEvent.click(screen.getByText("React"));
    fireEvent.click(await screen.findByLabelText("Vis alle emojis"));
    const search = await screen.findByPlaceholderText("Søg emoji...");
    fireEvent.change(search, { target: { value: "pizza" } });
    fireEvent.click(await screen.findByRole("img", { name: "🍕" }));
    expect(onSelect).toHaveBeenCalledWith("🍕", null);
    expect(screen.queryByPlaceholderText("Søg emoji...")).toBeNull();
  });

  it("closes on Escape without it too, like every dropdown (OSO-1112)", async () => {
    renderPicker(false);
    const search = await screen.findByPlaceholderText("Søg emoji...");
    fireEvent.keyDown(search, { key: "Escape" });
    expect(screen.queryByPlaceholderText("Søg emoji...")).toBeNull();
  });
});

describe("EmojiReactionPicker (group mode, custom-emoji scoping)", () => {
  it("drops a frequently-used custom emoji that doesn't belong to this group", async () => {
    server.use(
      http.get("/api/v1/me/emoji-frequencies", () =>
        HttpResponse.json(
          collection([{ emoji: "not_shared_emoji", url: "/not-shared.png", count: 3 }])
        )
      ),
      http.get("/api/v1/groups/10/emojis", () =>
        HttpResponse.json(collection([emoji(100, "shared_emoji", "/shared.png")]))
      )
    );

    render(
      <EmojiReactionPicker onSelect={() => {}} groupId={10}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));
    fireEvent.click(await screen.findByLabelText("Vis alle emojis"));

    // The group's own custom emoji still shows in the grid...
    await waitFor(() => expect(screen.getByAltText(":shared_emoji:")).toBeDefined());
    // ...but the frequently-used row must not surface the other group's
    // emoji just because the user reacted with it elsewhere (OSO-389).
    // Scoped to the row: a grid-wide query would pass for the wrong reason.
    const frequentRow = screen.getByTestId("frequent-row");
    expect(within(frequentRow).queryByAltText(":not_shared_emoji:")).toBeNull();
    expect(within(frequentRow).queryByText(":not_shared_emoji:")).toBeNull();
  });

  // OSO-1627: a custom shortcode the server sends without a picture (an old
  // row whose stored URL is not published) was drawn as its `:name:` text.
  it("draws a picture-less custom emoji from the group's own, and drops one the group lacks", async () => {
    server.use(
      http.get("/api/v1/me/emoji-frequencies", () =>
        HttpResponse.json(
          collection([
            { emoji: "gone_emoji", url: null, count: 5 },
            { emoji: "old_emoji", url: null, count: 4 },
            { emoji: "🎉", url: null, count: 2 },
          ])
        )
      ),
      http.get("/api/v1/groups/10/emojis", () =>
        HttpResponse.json(collection([emoji(101, "old_emoji", "/old.png")]))
      )
    );

    render(
      <EmojiReactionPicker onSelect={() => {}} groupId={10}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));
    fireEvent.click(await screen.findByLabelText("Vis alle emojis"));

    const frequentRow = await screen.findByTestId("frequent-row");
    await waitFor(() => expect(within(frequentRow).getByAltText(":old_emoji:").getAttribute("src")).toBe("/old.png"));
    expect(within(frequentRow).getByRole("img", { name: "🎉" })).toBeDefined();
    expect(within(frequentRow).queryByText(":gone_emoji:")).toBeNull();
    expect(within(frequentRow).queryByAltText(":gone_emoji:")).toBeNull();
  });

  /**
   * This case was DELETED in the /api/v1 migration on the grounds that "`GET
   * /me/emoji-frequencies` takes no group scope, because v1 applies that
   * visibility on the side that can enforce it". The route says the opposite:
   * `?groups=1,2` names the groups whose custom emoji may appear, and
   * omitting it means standard emoji ONLY. Without the parameter the frequent
   * row could never contain a custom emoji again, so it is asserted here on
   * the wire — the client-side filter below cannot put back an emoji the
   * server was never asked for.
   */
  it("asks the server to scope the frequent row to this group", async () => {
    let seen: URL | null = null;
    server.use(
      http.get("/api/v1/me/emoji-frequencies", ({ request }) => {
        seen = new URL(request.url);
        return HttpResponse.json(collection([]));
      }),
      http.get("/api/v1/groups/10/emojis", () => HttpResponse.json(collection([])))
    );

    render(
      <EmojiReactionPicker onSelect={() => {}} groupId={10}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));

    await waitFor(() => expect(seen).not.toBeNull());
    expect(seen!.searchParams.get("groups")).toBe("10");
  });

  it("shows a frequently-used emoji that DOES belong to this group", async () => {
    server.use(
      // Contract-faithful: a CUSTOM emoji comes back only for a request that
      // named the group it belongs to. An unscoped request gets the standard
      // emoji the server would narrow it to.
      http.get("/api/v1/me/emoji-frequencies", ({ request }) => {
        const groups = new URL(request.url).searchParams.get("groups") ?? "";
        return HttpResponse.json(
          collection(
            groups.split(",").includes("10")
              ? [{ emoji: "shared_emoji", url: "/shared.png", count: 40 }]
              : []
          )
        );
      }),
      http.get("/api/v1/groups/10/emojis", () =>
        HttpResponse.json(collection([emoji(100, "shared_emoji", "/shared.png")]))
      )
    );

    render(
      <EmojiReactionPicker onSelect={() => {}} groupId={10}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));

    // The quick bar leads with the group's own emoji, then the defaults.
    const own = await screen.findByAltText(":shared_emoji:");
    const bar = screen.getByLabelText("Vis alle emojis").parentElement!;
    const buttons = within(bar).getAllByRole("button");
    expect(buttons[0]!.contains(own)).toBe(true);
    expect(within(buttons[1]!).getByRole("img", { name: "👍" })).toBeDefined();
  });

  it("falls back to the default reactions when the filter empties the row", async () => {
    server.use(
      http.get("/api/v1/me/emoji-frequencies", () =>
        HttpResponse.json(
          // Every entry is a custom emoji from another group, so the
          // group-scoping filter strips the row to nothing — the quick bar
          // must still offer the defaults rather than just a lone "+".
          collection([
            { emoji: "not_shared_emoji", url: "/not-shared.png", count: 2 },
            { emoji: "other_emoji", url: "/other.png", count: 1 },
          ])
        )
      ),
      http.get("/api/v1/groups/10/emojis", () => HttpResponse.json(collection([])))
    );

    render(
      <EmojiReactionPicker onSelect={() => {}} groupId={10}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );

    fireEvent.click(screen.getByText("React"));

    await waitFor(() => expect(screen.getByRole("img", { name: "👍" })).toBeDefined());
    expect(screen.getByRole("img", { name: "😂" })).toBeDefined();
    expect(screen.queryByAltText(":not_shared_emoji:")).toBeNull();
  });
});

/**
 * FOUND IN REVIEW of OSO-638. The bottom sheet was given `escape: false` on
 * the reasoning that its caller already answers Escape. True of `EmojiPicker`;
 * FALSE of this one, which passes `escape: false` to its own `useDismissable`.
 * So the reaction sheet became a focus-trapping `aria-modal` with no keyboard
 * way out — and because registering an Escape layer at all demotes whatever
 * the sheet sits inside, the lightbox behind it stopped answering Escape too.
 */
describe("EmojiReactionPicker — the phone's drawer answers Escape", () => {
  it("closes the sheet on Escape", async () => {
    // Below `sm`, so the picker renders as the bottom sheet rather than the
    // anchored popover. The component asks once, when it opens.
    vi.stubGlobal(
      "matchMedia",
      vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })),
    );
    render(
      <>
        <EmojiReactionPicker onSelect={() => {}} conversationId={1}>
          <button type="button">React</button>
        </EmojiReactionPicker>
        {/* On a phone the sheet is the one drawer, drawn by the root's host. */}
        <DrawerHost />
      </>,
      { wrapper },
    );

    fireEvent.click(screen.getByText("React"));
    expect(await screen.findByRole("dialog", { name: "Vælg reaktion" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(screen.queryByRole("dialog", { name: "Vælg reaktion" })).toBeNull();
    vi.unstubAllGlobals();
  });
});

describe("EmojiReactionPicker (always six)", () => {
  const openBar = () => {
    render(
      <EmojiReactionPicker onSelect={() => {}} groupId={10}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );
    fireEvent.click(screen.getByText("React"));
  };
  const emojiButtons = () =>
    within(screen.getByLabelText("Vis alle emojis").parentElement!)
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-label") !== "Vis alle emojis");

  it("tops three most-used up to six with the defaults they don't repeat", async () => {
    server.use(
      http.get("/api/v1/me/emoji-frequencies", () =>
        HttpResponse.json(
          collection([
            { emoji: "😄", url: null, count: 9 },
            { emoji: "👍", url: null, count: 5 },
            { emoji: "shared_emoji", url: "/shared.png", count: 2 },
          ])
        )
      ),
      http.get("/api/v1/groups/10/emojis", () =>
        HttpResponse.json(collection([emoji(100, "shared_emoji", "/shared.png")]))
      )
    );
    openBar();

    await screen.findByAltText(":shared_emoji:");
    const buttons = emojiButtons();
    expect(buttons).toHaveLength(6);
    // Most used first, in their order; then the defaults, 👍 not twice.
    expect(within(buttons[0]!).getByRole("img", { name: "😄" })).toBeDefined();
    expect(within(buttons[1]!).getByRole("img", { name: "👍" })).toBeDefined();
    expect(within(buttons[2]!).getByAltText(":shared_emoji:")).toBeDefined();
    expect(screen.getAllByRole("img", { name: "👍" })).toHaveLength(1);
  });

  it("shows placeholders, not the defaults, until the reader's row is in", async () => {
    let answer: () => void = () => {};
    server.use(
      http.get("/api/v1/me/emoji-frequencies", async () => {
        await new Promise<void>((resolve) => (answer = resolve));
        return HttpResponse.json(collection([{ emoji: "😄", url: null, count: 9 }]));
      }),
      http.get("/api/v1/groups/10/emojis", () => HttpResponse.json(collection([])))
    );
    openBar();

    await screen.findByLabelText("Vis alle emojis");
    expect(emojiButtons()).toHaveLength(0);
    expect(screen.queryByRole("img", { name: "👍" })).toBeNull();

    answer();
    await screen.findByRole("img", { name: "😄" });
    expect(emojiButtons()).toHaveLength(6);
  });
});

describe("EmojiReactionPicker (your reaction is marked)", () => {
  it("draws the reaction you already have as pressed in the quick bar", async () => {
    render(
      <EmojiReactionPicker onSelect={() => {}} conversationId={1} selected={[{ emoji: "😂", url: null }]}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );
    fireEvent.click(screen.getByText("React"));

    const mine = (await screen.findByRole("img", { name: "😂" })).closest("button")!;
    expect(mine.getAttribute("aria-pressed")).toBe("true");
    expect(screen.getByRole("img", { name: "👍" }).closest("button")!.getAttribute("aria-pressed")).toBe("false");
  });

  it("puts a reaction you have that is not among the six first, still six wide", async () => {
    render(
      <EmojiReactionPicker onSelect={() => {}} conversationId={1} selected={[{ emoji: "🪨", url: null }]}>
        <button type="button">React</button>
      </EmojiReactionPicker>,
      { wrapper }
    );
    fireEvent.click(screen.getByText("React"));

    const rock = (await screen.findByRole("img", { name: "🪨" })).closest("button")!;
    expect(rock.getAttribute("aria-pressed")).toBe("true");
    const bar = within(screen.getByLabelText("Vis alle emojis").parentElement!).getAllByRole("button");
    expect(bar[0]).toBe(rock);
    expect(bar).toHaveLength(7); // six emoji and the "+"
  });
});

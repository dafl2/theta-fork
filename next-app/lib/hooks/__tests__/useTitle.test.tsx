import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, waitFor } from "@testing-library/react";

const { unreadMock } = vi.hoisted(() => ({ unreadMock: vi.fn() }));

vi.mock("@/lib/hooks/useConversations", () => ({
  useUnreadBadgeTotal: unreadMock,
}));

import { useTitle } from "../useTitle";

/**
 * THE TAB TITLE, AND THE `(N)` IN FRONT OF IT (OSO-709)
 *
 * The count is everything unread — notifications and conversations — so these
 * tests speak in totals, not in which half the number came from; that addition
 * belongs to `useUnreadBadgeTotal` and is tested where it is made.
 *
 * THE TITLELESS ROUTE IS NOT A HYPOTHETICAL. Nothing calls `useTitle()` bare,
 * but around twenty callers are `useTitle(group ? `… — ${group.name}` :
 * undefined)` — so every one of those routes IS titleless for as long as its
 * data is loading, which is exactly when Next commits the layout's own
 * "Theta" over the top. Without the two cases below the count would blink out
 * on each of them until the group arrived.
 */
function Screen({ suffix }: { suffix?: string | null }) {
  useTitle(suffix);
  return null;
}

/**
 * What Next does after this hook's effect has run: it commits the layout's own
 * hoisted <title>, which is the bare fallback and knows nothing about unread
 * counts. The observer in the hook is what has to answer it.
 */
async function nextStreamsItsOwnTitle() {
  document.title = "Theta";
  await new Promise((resolve) => setTimeout(resolve, 0));
}

beforeEach(() => {
  unreadMock.mockReturnValue(0);
  document.title = "";
});

describe("useTitle", () => {
  it("names the route and the site, with nothing in front while all is read", () => {
    render(<Screen suffix="Beskeder" />);
    expect(document.title).toBe("Beskeder | Theta");
  });

  it("puts the combined unread count in front of the route's title", () => {
    unreadMock.mockReturnValue(3);
    render(<Screen suffix="Beskeder" />);
    expect(document.title).toBe("(3) Beskeder | Theta");
  });

  it("counts on a route with no title of its own too", () => {
    unreadMock.mockReturnValue(7);
    render(<Screen />);
    expect(document.title).toBe("(7) Theta");
  });

  it("drops the count the moment nothing is unread", () => {
    unreadMock.mockReturnValue(2);
    const { rerender } = render(<Screen suffix="Beskeder" />);
    expect(document.title).toBe("(2) Beskeder | Theta");

    unreadMock.mockReturnValue(0);
    rerender(<Screen suffix="Beskeder" />);
    expect(document.title).toBe("Beskeder | Theta");
  });

  it("re-applies the count after Next commits its own <title> over it", async () => {
    unreadMock.mockReturnValue(4);
    render(<Screen suffix="Beskeder" />);

    await nextStreamsItsOwnTitle();

    expect(document.title).toBe("(4) Beskeder | Theta");
  });

  /**
   * The titleless route is the case the observer's second condition used to
   * exclude, and the one a prefix creates: there IS now something to restore
   * over the fallback even when the route contributes no suffix at all.
   */
  it("re-applies the count on a titleless route as well", async () => {
    unreadMock.mockReturnValue(4);
    render(<Screen />);

    await nextStreamsItsOwnTitle();

    expect(document.title).toBe("(4) Theta");
  });

  /**
   * THE ROUTES THAT ALSO SHIP SERVER METADATA — the group page, the single
   * post, the event, the profile — which is most of where people are.
   *
   * The root layout's template is `"%s | Theta"` and `generateMetadata` passes
   * the same name `useTitle` is given, so what Next commits over us is our own
   * title minus the count. Matching only the bare fallback left the `(N)`
   * showing for one frame and gone for the rest of the visit.
   */
  it("re-applies the count over the route's own server metadata title", async () => {
    unreadMock.mockReturnValue(2);
    render(<Screen suffix="Gruppenavn" />);
    expect(document.title).toBe("(2) Gruppenavn | Theta");

    // What `generateMetadata` + the layout template produce, verbatim.
    document.title = "Gruppenavn | Theta";
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.title).toBe("(2) Gruppenavn | Theta");
  });

  /**
   * A NAME WITH A SHORTCODE IN IT, which is where the rule above first failed.
   *
   * `generateMetadata` passes the group's name RAW and the layout template
   * appends the suffix, so the server's title still carries `:earth_africa:`
   * while this hook has already resolved it to the emoji. Recognising only our
   * own spelling meant the count vanished for every group whose name carries
   * one.
   */
  it("re-applies the count over the server's UNRESOLVED spelling of the name", async () => {
    unreadMock.mockReturnValue(5);
    render(<Screen suffix="Klima :earth_africa:" />);

    // ONE COMMIT WITH THE SHORTCODE STILL IN IT. The catalog that resolves it
    // is downloaded rather than bundled (`loadEmojiCatalog`), and this hook
    // asks for it only for a title that actually contains a colon — so the
    // raw name is what the tab says until it lands, which is also what the
    // server said for the whole of its first paint.
    expect(document.title).toBe("(5) Klima :earth_africa: | Theta");
    await waitFor(() => expect(document.title).toBe("(5) Klima 🌍 | Theta"));

    // What the server commits: the raw name through `"%s | Theta"`.
    document.title = "Klima :earth_africa: | Theta";
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.title).toBe("(5) Klima 🌍 | Theta");
  });

  /**
   * ...and never over a title this hook did not compute. Mid-navigation the
   * NEXT route's metadata lands while this effect is still mounted, and it has
   * to be allowed to win, or the tab keeps naming the page being left.
   */
  it("leaves another route's title alone", async () => {
    unreadMock.mockReturnValue(2);
    render(<Screen suffix="Gruppenavn" />);

    document.title = "En anden side | Theta";
    await new Promise((resolve) => setTimeout(resolve, 0));

    expect(document.title).toBe("En anden side | Theta");
  });

  it("leaves the fallback alone when there is nothing to put in front of it", async () => {
    render(<Screen />);

    await nextStreamsItsOwnTitle();

    expect(document.title).toBe("Theta");
  });
});

import { describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import type { components } from "@theta/api-client";
import { SearchResultRow } from "../SearchResultRow";

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

type SearchHit = components["schemas"]["SearchResult"];

/**
 * A RESULT ROW SHOWS EVERYTHING THE HIT CARRIES
 *
 * The complaint in OSO-360 was that a search result is a bare line: no
 * content, no context, no time. Three fields the hit DID carry were being
 * dropped on the floor by both surfaces: a post's `createdAt`, an event's
 * `startsAt`, and the privacy of a group or event. The rest was the contract,
 * and OSO-499 widened it: author, snippet and covers (the last tests below).
 *
 * An event result that would not say WHEN THE EVENT IS was the emptiest of
 * the three, and is the case worth pinning hardest.
 */

// Ids on the wire are branded, so a literal takes the double cast the other
// v1 fixtures in this suite use.
const hit = (h: unknown) => h as SearchHit;

describe("SearchResultRow", () => {
  // No `author` at all: a server from before OSO-499. The row is drawn as it was.
  it("gives a post its group AND when it was written", () => {
    render(
      <SearchResultRow
        result={hit({
          resultType: "post",
          id: 1,
          title: "Nogen har set en ræv i parken",
          group: { id: 2, slug: "naboer", name: "Naboer i Nørrebro" },
          permalink: "/grupper/naboer/opslag/1",
          createdAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
        })}
      />,
    );

    expect(screen.getByText("Nogen har set en ræv i parken")).toBeTruthy();
    expect(screen.getByText("Opslag i Naboer i Nørrebro")).toBeTruthy();
    // TimeAgo's own shape — three hours ago is "3t".
    expect(screen.getByText("3t")).toBeTruthy();
    expect(screen.getByRole("link").getAttribute("href")).toBe(
      "/grupper/naboer/opslag/1",
    );
  });

  // OSO-1583: a comment whose text matched, under the start of its post.
  it("draws a comment as its author, its group, the post it is on and the matched passage", () => {
    const comment = {
      resultType: "comment",
      id: 9,
      title: "Jeg så en ræv ved skuret",
      post: { id: 1, excerpt: "Hvem har set min cykel?" },
      group: { id: 2, slug: "2", name: "Naboer i Nørrebro" },
      groupCoverImageUrl: null,
      author: { id: 5, name: "Asta Holm", avatar: { small: "", medium: "", large: "" } },
      snippet: { text: "Jeg så en ræv ved skuret", highlights: [{ start: 10, end: 13 }] },
      permalink: "/grupper/2/opslag/1#kommentar-9",
      createdAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    };
    const { unmount } = render(<SearchResultRow result={hit(comment)} />);
    expect(screen.getByText("Asta Holm")).toBeTruthy();
    expect(screen.getByText("Kommentar i Naboer i Nørrebro")).toBeTruthy();
    expect(screen.getByText("Kommentar til “Hvem har set min cykel?”")).toBeTruthy();
    expect(screen.getByText("ræv").tagName).toBe("MARK");
    expect(screen.getByRole("link").getAttribute("href")).toBe("/grupper/2/opslag/1#kommentar-9");
    unmount();

    // An anonymous comment on a post without text: no name, and no line about the post.
    render(<SearchResultRow result={hit({ ...comment, author: null, post: { id: 1, excerpt: null } })} />);
    expect(screen.getByText("Anonym")).toBeTruthy();
    expect(screen.queryByText(/Kommentar til/)).toBeNull();
  });

  it("says WHEN an event starts — the field both surfaces used to drop", () => {
    render(
      <SearchResultRow
        result={hit({
          resultType: "event",
          id: 7,
          title: "Fællesspisning",
          startsAt: "2026-09-12T15:00:00.000Z",
          isPrivate: false,
          permalink: "/begivenheder/7",
          createdAt: "2026-08-01T09:00:00.000Z",
        })}
      />,
    );

    expect(screen.getByText("Begivenhed")).toBeTruthy();
    expect(screen.getByText(/12\. september/)).toBeTruthy();
    // Public: nothing claims otherwise.
    expect(screen.queryByLabelText("Privat")).toBeNull();
  });

  it("marks a private event and a non-public group, and leaves public ones alone", () => {
    const { unmount } = render(
      <SearchResultRow
        result={hit({
          resultType: "event",
          id: 8,
          title: "Bestyrelsesmøde",
          startsAt: "2026-09-12T15:00:00.000Z",
          isPrivate: true,
          permalink: "/begivenheder/8",
          createdAt: "2026-08-01T09:00:00.000Z",
        })}
      />,
    );
    expect(screen.getByLabelText("Privat")).toBeTruthy();
    unmount();

    const group = (privacyLevel: string) =>
      hit({
        resultType: "group",
        id: 3,
        title: "Albumklubben",
        slug: "albumklubben",
        privacyLevel,
        permalink: "/grupper/albumklubben",
        createdAt: "2026-08-01T09:00:00.000Z",
      });

    const shown = render(<SearchResultRow result={group("private_group")} />);
    expect(screen.getByText("Gruppe")).toBeTruthy();
    expect(screen.getByLabelText("Privat")).toBeTruthy();
    shown.unmount();

    render(<SearchResultRow result={group("public_group")} />);
    expect(screen.queryByLabelText("Privat")).toBeNull();
  });

  it("tells the caller a result was followed, so the dropdown can close itself", () => {
    const onNavigate = vi.fn();
    render(
      <SearchResultRow
        onNavigate={onNavigate}
        result={hit({
          resultType: "group",
          id: 3,
          title: "Albumklubben",
          slug: "albumklubben",
          privacyLevel: "public_group",
          permalink: "/grupper/albumklubben",
          createdAt: "2026-08-01T09:00:00.000Z",
        })}
      />,
    );

    fireEvent.click(screen.getByRole("link"));
    expect(onNavigate).toHaveBeenCalledTimes(1);
  });

  /**
   * OSO-499: a hit is a small representation now — the author's face and
   * name, the group with its cover, and the passage that matched with the
   * matched words marked. The snippet is TEXT plus ranges; a member's markup
   * in it must come out as the characters they typed.
   */
  it("shows a post's author, its group and the matched passage with the match in bold", () => {
    const { container } = render(
      <SearchResultRow
        result={hit({
          resultType: "post",
          id: 1,
          title: "Vi mødes i haven",
          group: { id: 2, slug: "2", name: "Fælleshaven" },
          groupCoverImageUrl: "https://media.example/cover-thumb.jpg",
          author: { id: 9, name: "Anna Holm", avatar: { small: "https://media.example/a.png", medium: "", large: "" }, isBot: false },
          snippet: { text: "… plant <b>tomater</b> nu …", highlights: [{ start: 11, end: 18 }] },
          permalink: "/grupper/2/opslag/1",
          createdAt: new Date().toISOString(),
        })}
      />,
    );

    expect(screen.getByText("Anna Holm")).toBeTruthy();
    expect(screen.getByText("Opslag i Fælleshaven")).toBeTruthy();
    expect(container.querySelector("mark")?.textContent).toBe("tomater");
    // The typed markup is text, not an element.
    expect(container.querySelector("b")).toBeNull();
    expect(container.textContent).toContain("plant <b>tomater</b> nu");
    // The snippet stands in for the label, which would say the same thing twice.
    expect(screen.queryByText("Vi mødes i haven")).toBeNull();
  });

  it("names nobody on an anonymous post, and falls back to the label without a snippet", () => {
    render(
      <SearchResultRow
        result={hit({
          resultType: "post",
          id: 1,
          title: "Vi mødes i haven",
          group: { id: 2, slug: "2", name: "Fælleshaven" },
          groupCoverImageUrl: null,
          author: null,
          snippet: null,
          permalink: "/grupper/2/opslag/1",
          createdAt: new Date().toISOString(),
        })}
      />,
    );

    expect(screen.getByText("Anonym")).toBeTruthy();
    expect(screen.getByText("Vi mødes i haven")).toBeTruthy();
  });

  it("says which group an event belongs to", () => {
    render(
      <SearchResultRow
        result={hit({
          resultType: "event",
          id: 7,
          title: "Fællesspisning",
          startsAt: "2026-09-12T15:00:00.000Z",
          isPrivate: false,
          group: { id: 2, slug: "2", name: "Fælleshaven" },
          permalink: "/begivenheder/7",
          createdAt: "2026-08-01T09:00:00.000Z",
        })}
      />,
    );

    expect(screen.getByText("i Fælleshaven")).toBeTruthy();
  });

  it("heads the row with the author's own title, over the matched passage", () => {
    const { container } = render(
      <SearchResultRow
        result={hit({
          resultType: "post",
          id: 1,
          title: "Arbejdsdag lørdag",
          postTitle: "Arbejdsdag lørdag",
          group: { id: 2, slug: "2", name: "Fælleshaven" },
          groupCoverImageUrl: null,
          author: { id: 9, name: "Anna Holm", avatar: { small: "", medium: "", large: "" }, isBot: false },
          snippet: { text: "Vi planter tomater", highlights: [{ start: 11, end: 18 }] },
          permalink: "/grupper/2/opslag/1",
          createdAt: new Date().toISOString(),
        })}
      />,
    );

    expect(screen.getByText("Arbejdsdag lørdag")).toBeTruthy();
    expect(container.querySelector("mark")?.textContent).toBe("tomater");
    expect(screen.getByText("Anna Holm")).toBeTruthy();
  });

  it("draws a post from a server without OSO-499 as before — not as anonymous", () => {
    render(
      <SearchResultRow
        result={hit({
          resultType: "post",
          id: 1,
          title: "Vi mødes i haven",
          group: { id: 2, slug: "2", name: "Fælleshaven" },
          permalink: "/grupper/2/opslag/1",
          createdAt: new Date().toISOString(),
        })}
      />,
    );

    expect(screen.queryByText("Anonym")).toBeNull();
    expect(screen.getByText("Vi mødes i haven")).toBeTruthy();
  });

  /**
   * THE DROPDOWN HAS NO SECTION HEADINGS, so each row must say its own kind —
   * in its accessible name, and by its leading shape, never by colour alone.
   */
  describe("says what kind of thing each row is", () => {
    const post = hit({
      resultType: "post",
      id: 1,
      title: "Vi mødes i haven",
      group: { id: 2, slug: "2", name: "Fælleshaven" },
      groupCoverImageUrl: null,
      author: { id: 9, name: "Anna Holm", avatar: { small: "https://media.example/a.png", medium: "", large: "" }, isBot: false },
      snippet: null,
      permalink: "/grupper/2/opslag/1",
      createdAt: new Date().toISOString(),
    });
    const group = hit({
      resultType: "group",
      id: 3,
      title: "Albumklubben",
      slug: "3",
      privacyLevel: "public_group",
      coverImageUrl: null,
      memberCount: 1234,
      permalink: "/grupper/3",
      createdAt: "2026-08-01T09:00:00.000Z",
    });
    const event = hit({
      resultType: "event",
      id: 7,
      title: "Fællesspisning",
      startsAt: "2026-09-12T15:00:00.000Z",
      isPrivate: false,
      group: null,
      permalink: "/begivenheder/7",
      createdAt: "2026-08-01T09:00:00.000Z",
    });

    it("puts the kind in each link's accessible name", () => {
      render(
        <>
          <SearchResultRow result={post} />
          <SearchResultRow result={group} />
          <SearchResultRow result={event} />
        </>,
      );
      expect(screen.getByRole("link", { name: /^Anna Holm Opslag i Fælleshaven/ })).toBeTruthy();
      expect(screen.getByRole("link", { name: /^Albumklubben Gruppe,\s?1\.234 medlemmer$/ })).toBeTruthy();
      expect(screen.getByRole("link", { name: /^Fællesspisning Begivenhed,\s?12\. september/ })).toBeTruthy();
    });

    it("leads with a different shape for each kind", () => {
      const { container } = render(
        <>
          <SearchResultRow result={post} />
          <SearchResultRow result={group} />
          <SearchResultRow result={event} />
        </>,
      );
      const [p, g, e] = [...container.querySelectorAll("a")].map((a) => a.firstElementChild as HTMLElement);
      // The author's face, round.
      expect(p!.tagName).toBe("IMG");
      expect(p!.className).toContain("rounded-full");
      // The group's initials on a square — not a face.
      expect(g!.className).toContain("rounded-lg");
      expect(g!.textContent).toBe("Al");
      // The event's day and month, drawn by a border that forced colours keep.
      expect(e!.textContent).toBe("SEP12");
      expect(e!.className).toContain("border");
      expect(e!.getAttribute("aria-hidden")).toBe("true");
    });

    it("leaves the member count out when the server sends none", () => {
      const older = { ...(group as unknown as Record<string, unknown>) };
      delete older.memberCount;
      render(<SearchResultRow result={hit(older)} />);
      expect(screen.queryByText(/medlem/)).toBeNull();
    });

  });
});

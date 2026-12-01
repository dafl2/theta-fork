import { describe, it, expect, vi, afterEach } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { UserProfile } from "@theta/api-client";
import { thetaApi } from "@/lib/api/theta";
import { PostHtml, retargetMentionHrefs, unlinkHashtags } from "../PostHtml";
import { HOVER_CARD_OPEN_DELAY, HOVER_CARD_CLOSE_DELAY } from "../ProfileHoverCard";

const user = vi.mocked(thetaApi.user);

/** Enough of a profile for the card to render its button. */
function profileFixture(overrides: Record<string, unknown> = {}): UserProfile {
  return {
    id: 191,
    name: "Niels",
    avatar: { small: "", medium: "", large: "" },
    coverUrl: null,
    bio: null,
    createdAt: "2026-01-01T00:00:00Z",
    membershipInGroup: null,
    affiliation: null,
    can: { edit: false, message: false, block: true, unblock: false },
    ...overrides,
  } as unknown as UserProfile;
}

afterEach(() => user.mockReset());

vi.mock("@/lib/api/theta", () => ({
  thetaApi: { user: vi.fn(), userMessaging: vi.fn() },
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

/**
 * A STORED MENTION ANCHOR MUST OPEN THE PERSON IT NAMES — AND IT CAN
 *
 * `src/lib/markdown.ts:113-115` writes THREE attributes on a mention:
 * `href="/profil/{username}"`, `class="mention"` AND `data-user-id="{id}"`.
 * The sanitiser allowlist keeps the third, `test/markdown.test.ts` pins it,
 * quirk R11 records the shape, and Q43 records that the ETL re-rendered every
 * migrated post through the same renderer. Checked against the corpus itself:
 *
 *     select id, body_html from posts where body_html like '%/profil/%';
 *     -- 9 rows, EVERY ONE carrying data-user-id, e.g.
 *     --   href="/profil/nielsoerbaek" ... data-user-id="191"
 *     --   href="/profil/10181"        ... data-user-id="181"
 *     select count(*) from posts
 *      where body_html like '%class="mention"%'
 *        and body_html not like '%data-user-id%';   -- 0
 *
 * So the id is never missing, and `/profil/` being id-addressed (O-21a) is not
 * a reason to break the link — it is a reason to rewrite it from the attribute
 * that is already in the tag.
 */
describe("PostHtml mention anchors", () => {
  it("rewrites a readable-handle mention to the id in its own tag", () => {
    // The exact markup of post 56588 in the corpus.
    const { container } = render(
      <PostHtml
        html={
          '<p>Hvad så <a href="/profil/nielsoerbaek" class="mention" data-user-id="191">@nielsoerbaek</a> ?</p>'
        }
      />,
    );

    const anchor = container.querySelector("a.mention")!;
    // Was `/profil/nielsoerbaek` -> a hard 404 on an id-addressed route.
    expect(anchor.getAttribute("href")).toBe("/profil/191");
    expect(anchor.textContent).toBe("@nielsoerbaek");
  });

  /**
   * THE COLLISION CASE, and the one that must not be "solved" by trusting the
   * href: `10181` is user 181's USERNAME and also a different real user's id.
   * The tag says `data-user-id="181"`, so the link goes to 181.
   */
  it("rewrites a numeric-handle mention to the mentioned user, not the collision", () => {
    const { container } = render(
      <PostHtml html={'<p><a href="/profil/10181" class="mention" data-user-id="181">@10181</a></p>'} />,
    );

    const anchor = container.querySelector("a.mention")!;
    expect(anchor.getAttribute("href")).toBe("/profil/181");
    // Neither the stranger's profile nor a dead, non-navigating anchor.
    expect(anchor.getAttribute("href")).not.toBe("/profil/10181");
    expect(anchor.getAttribute("href")).not.toBeNull();
  });

  /**
   * The rewrite is applied to the STRING, so it survives every re-render. A
   * DOM mutation does not: `dangerouslySetInnerHTML` is re-applied on the next
   * render (the `mounted` flip is one, every hover-card open is another) and
   * the anchor comes back with its stored href.
   */
  it("stays rewritten across the re-render that follows mount", () => {
    const html = '<a href="/profil/10184" class="mention" data-user-id="184">@Y</a>';
    const { container, rerender } = render(<PostHtml html={html} />);
    rerender(<PostHtml html={html} />);

    expect(container.querySelector("a.mention")!.getAttribute("href")).toBe("/profil/184");
  });

  it("does not touch ordinary links that happen to sit in the body", () => {
    const { container } = render(
      <PostHtml html={'<p><a href="/grupper/testgruppe">Gruppen</a></p>'} />,
    );

    expect(container.querySelector("a")!.getAttribute("href")).toBe("/grupper/testgruppe");
    expect(screen.getByText("Gruppen")).toBeDefined();
  });

  describe("retargetMentionHrefs, directly", () => {
    it("leaves a non-mention link to a profile alone", () => {
      // Only `a.mention` is rewritten. A hand-typed profile link is the
      // author's own, already an id, and correct.
      const html = '<a href="/profil/181">min profil</a>';
      expect(retargetMentionHrefs(html)).toBe(html);
    });

    it("does not match `mention` as a substring of another class", () => {
      const html = '<a class="mentioned-elsewhere" href="/profil/10181" data-user-id="181">x</a>';
      expect(retargetMentionHrefs(html)).toBe(html);
    });

    it("rewrites a mention pointing somewhere other than /profil/ too", () => {
      // The renderer cannot emit this, but if a mention's href is ever wrong
      // the id is still the authority on where it goes.
      const out = retargetMentionHrefs('<a class="mention" href="/grupper/10181" data-user-id="181">@G</a>');
      expect(out).toContain('href="/profil/181"');
      expect(out).not.toContain("/grupper/10181");
    });

    it("adds an href to a mention that somehow has none", () => {
      const out = retargetMentionHrefs('<a class="mention" data-user-id="181">@A</a>');
      expect(out).toBe('<a href="/profil/181" class="mention" data-user-id="181">@A</a>');
    });

    it("handles several mentions in one body independently", () => {
      const out = retargetMentionHrefs(
        '<a href="/profil/10181" class="mention" data-user-id="181">@A</a>' +
          '<a href="/profil/niels" class="mention" data-user-id="191">@B</a>' +
          '<a href="/grupper/x">g</a>',
      );
      expect(out).toContain('href="/profil/181"');
      expect(out).toContain('href="/profil/191"');
      expect(out).toContain('href="/grupper/x"');
      expect(out).not.toContain("/profil/10181");
      expect(out).not.toContain("/profil/niels");
    });

    /**
     * THE ONLY SUBSTRING THIS FUNCTION EVER COPIES INTO ITS OUTPUT is
     * `data-user-id`'s run of digits, which is what makes a regex over HTML
     * acceptable here: an href carrying escaped quotes is REPLACED, never
     * reassembled, so nothing attacker-shaped survives into the markup.
     */
    it("replaces a hostile href wholesale rather than copying any of it", () => {
      const out = retargetMentionHrefs(
        '<a class="mention" href="/profil/10181&quot; onclick=&quot;evil()" data-user-id="181">@A</a>',
      );
      expect(out).toBe('<a class="mention" href="/profil/181" data-user-id="181">@A</a>');
      expect(out).not.toContain("onclick");
    });

    /**
     * The backstop arm. The renderer cannot produce a mention without an id
     * and the corpus has none, but hand-written markup could: a NUMERIC handle
     * is ambiguous (`10181` is a username and a different user's id), so it
     * stops being a link rather than opening a stranger silently.
     */
    it("defuses an id-less mention whose handle is numeric", () => {
      const out = retargetMentionHrefs('<a class="mention" href="/profil/10181">@A</a>');
      expect(out).toBe('<a class="mention">@A</a>');
    });

    it("leaves an id-less mention with a readable handle to 404 loudly", () => {
      const html = '<a class="mention" href="/profil/nielsoerbaek">@A</a>';
      expect(retargetMentionHrefs(html)).toBe(html);
    });
  });
});

/**
 * THE MENTION CARD KEEPS THE PROMISE ITS ROLE MAKES — OSO-512
 *
 * `ProfileHoverCardPanel` announces `role="dialog"`, and there are TWO
 * triggers that render it. `ProfileHoverCard` implemented the contract; this
 * one — a raw `.mention` anchor inside cooked HTML — did not, so a keyboard
 * user got a card that said "dialog" and offered no way in and no way out, and
 * a screen-reader user was told about a dialog that could not be reached.
 *
 * Each test below asserts the PROPERTY its name claims, not the value the code
 * happens to produce: "does not open immediately" checks that nothing is
 * rendered before the delay AND that it is after, rather than checking a timer
 * was set.
 */
describe("PostHtml mention hover card, from the keyboard", () => {
  const MENTION =
    '<p>Hej <a href="/profil/nielsoerbaek" class="mention" data-user-id="191">@nielsoerbaek</a></p>';

  function renderWithCard() {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={qc}>
        <PostHtml html={MENTION} />
      </QueryClientProvider>,
    );
  }

  /**
   * The root cause under the two tests below, asserted on its own because it
   * is not really about the card: React 19 re-applies
   * `dangerouslySetInnerHTML` when the prop OBJECT is new, so an unrelated
   * state change rebuilt the cooked HTML and threw away the node the reader
   * was focused on. The property is node identity across a state change.
   */
  it("does not rebuild the cooked HTML when unrelated state changes", async () => {
    vi.useFakeTimers();
    try {
      const { container } = renderWithCard();
      const before = container.querySelector("a.mention");

      fireEvent.focus(before as HTMLElement);
      await act(async () => {
        vi.advanceTimersByTime(HOVER_CARD_OPEN_DELAY);
      });

      expect(document.querySelector('[role="dialog"]'), "the state did change").not.toBeNull();
      expect(container.querySelector("a.mention")).toBe(before);
      expect(document.contains(before)).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  it("does not open the card until the hover delay has passed", async () => {
    vi.useFakeTimers();
    try {
      const { container } = renderWithCard();
      const mention = container.querySelector("a.mention") as HTMLAnchorElement;

      fireEvent.focus(mention);
      // The defect: tabbing across a paragraph of mentions flashed a 300px
      // card at every stop, because focus opened it with no delay at all.
      expect(document.querySelector('[role="dialog"]')).toBeNull();

      await act(async () => {
        vi.advanceTimersByTime(HOVER_CARD_OPEN_DELAY);
      });
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    } finally {
      vi.useRealTimers();
    }
  });

  it("hands focus into the card on Tab, and back to the mention on Shift+Tab", async () => {
    user.mockResolvedValue(profileFixture({ can: { message: true } }));
    vi.useFakeTimers();
    try {
      const { container } = renderWithCard();
      const mention = container.querySelector("a.mention") as HTMLAnchorElement;
      mention.focus();
      fireEvent.focus(mention);
      await act(async () => {
        vi.advanceTimersByTime(HOVER_CARD_OPEN_DELAY);
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });

      const button = document.querySelector('[role="dialog"] button') as HTMLElement | null;
      expect(button, "the card should offer something to tab to").not.toBeNull();

      fireEvent.keyDown(mention, { key: "Tab" });
      expect(document.activeElement).toBe(button);

      // Shift+Tab from INSIDE the portal has to reach the same handler — which
      // it only does because the handler sits above both the cooked HTML and
      // the portal in the REACT tree.
      fireEvent.keyDown(button!, { key: "Tab", shiftKey: true });
      expect(document.activeElement).toBe(container.querySelector("a.mention"));
    } finally {
      vi.useRealTimers();
    }
  });

  /**
   * OSO-516. The keyboard handlers sit on a wrapper around the WHOLE cooked
   * body, so they hear every link in the post, not only the mentions. An
   * ordinary link is not a trigger: Tab from it must go where Tab goes, and
   * focus leaving it must not touch a card that some mention opened.
   */
  describe("with an ordinary link in the same post", () => {
    const MIXED =
      '<p>Se <a href="https://example.org">artiklen</a> og spørg ' +
      '<a href="/profil/nielsoerbaek" class="mention" data-user-id="191">@nielsoerbaek</a></p>';

    async function openByMouse(container: HTMLElement) {
      const mention = container.querySelector("a.mention") as HTMLAnchorElement;
      fireEvent.mouseOver(mention);
      await act(async () => {
        vi.advanceTimersByTime(HOVER_CARD_OPEN_DELAY);
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();
    }

    it("does not swallow Tab from an ordinary link while the card is open", async () => {
      user.mockResolvedValue(profileFixture({ can: { message: true } }));
      vi.useFakeTimers();
      try {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { container } = render(
          <QueryClientProvider client={qc}>
            <PostHtml html={MIXED} />
          </QueryClientProvider>,
        );
        await openByMouse(container);
        const link = container.querySelector('a[href="https://example.org"]') as HTMLElement;
        link.focus();

        // `fireEvent` returns false when a handler called preventDefault —
        // which is what hijacking the Tab looks like.
        const notPrevented = fireEvent.keyDown(link, { key: "Tab" });

        expect(notPrevented).toBe(true);
        expect(document.activeElement).toBe(link);
      } finally {
        vi.useRealTimers();
      }
    });

    it("keeps the card open when focus leaves an ordinary link", async () => {
      user.mockResolvedValue(profileFixture({ can: { message: true } }));
      vi.useFakeTimers();
      try {
        const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        const { container } = render(
          <QueryClientProvider client={qc}>
            <PostHtml html={MIXED} />
          </QueryClientProvider>,
        );
        await openByMouse(container);
        const link = container.querySelector('a[href="https://example.org"]') as HTMLElement;
        link.focus();
        fireEvent.blur(link, { relatedTarget: document.body });
        await act(async () => {
          vi.advanceTimersByTime(HOVER_CARD_CLOSE_DELAY);
        });

        expect(document.querySelector('[role="dialog"]')).not.toBeNull();
      } finally {
        vi.useRealTimers();
      }
    });
  });

  /**
   * OSO-516. Focus returns to the mention the card is ANCHORED to. The first
   * cut remembered the last mention that was focused instead, so a card the
   * mouse opened on B put focus on A when Escape closed it.
   */
  it("puts focus back on the mention the card was opened for, not the last one focused", async () => {
    user.mockResolvedValue(profileFixture({ can: { message: true } }));
    vi.useFakeTimers();
    try {
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { container } = render(
        <QueryClientProvider client={qc}>
          <PostHtml
            html={
              '<p><a href="/profil/a" class="mention" data-user-id="191">@a</a> og ' +
              '<a href="/profil/b" class="mention" data-user-id="192">@b</a></p>'
            }
          />
        </QueryClientProvider>,
      );
      const [a, b] = Array.from(container.querySelectorAll<HTMLAnchorElement>("a.mention"));

      // The reader tabbed to A, then tabbed on before it opened...
      a.focus();
      fireEvent.focus(a);
      fireEvent.blur(a, { relatedTarget: document.body });
      // ...and the mouse then opened the card on B.
      fireEvent.mouseOver(b);
      await act(async () => {
        vi.advanceTimersByTime(HOVER_CARD_OPEN_DELAY);
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      const button = document.querySelector('[role="dialog"] button') as HTMLElement;
      expect(button).not.toBeNull();
      button.focus();

      await act(async () => {
        fireEvent.keyDown(document, { key: "Escape" });
      });

      expect(document.querySelector('[role="dialog"]')).toBeNull();
      expect(document.activeElement).toBe(b);
    } finally {
      vi.useRealTimers();
    }
  });

  it("closes on Escape and puts focus back on the mention", async () => {
    user.mockResolvedValue(profileFixture({ can: { message: true } }));
    vi.useFakeTimers();
    try {
      const { container } = renderWithCard();
      const mention = container.querySelector("a.mention") as HTMLAnchorElement;
      mention.focus();
      fireEvent.focus(mention);
      await act(async () => {
        vi.advanceTimersByTime(HOVER_CARD_OPEN_DELAY);
      });
      await act(async () => {
        await vi.runOnlyPendingTimersAsync();
      });
      expect(document.querySelector('[role="dialog"]')).not.toBeNull();

      const button = document.querySelector('[role="dialog"] button') as HTMLElement;
      button.focus();
      await act(async () => {
        fireEvent.keyDown(document, { key: "Escape" });
      });

      expect(document.querySelector('[role="dialog"]')).toBeNull();
      // Not <body>: a keyboard user must not lose their place in the page.
      expect(document.activeElement).toBe(container.querySelector("a.mention"));
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("unlinkHashtags", () => {
  it("takes the dead link off a Discourse hashtag, and leaves other links be (OSO-1339)", () => {
    expect(unlinkHashtags('<a class="hashtag-cooked" href="/tag/strik">#strik</a>')).toBe('<a class="hashtag-cooked">#strik</a>');
    expect(unlinkHashtags("<a class='hashtag-cooked' href='/tag/x'>#x</a>")).toBe("<a class='hashtag-cooked'>#x</a>");
    const link = '<a href="https://theta.dk">theta.dk</a>';
    expect(unlinkHashtags(link)).toBe(link);
  });
});

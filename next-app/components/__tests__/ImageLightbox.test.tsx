import { describe, it, expect, vi } from "vitest";
import { render, fireEvent } from "@testing-library/react";
import { useState } from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Attachment, PostCard as V1PostCard } from "@theta/api-client";
import type { Ready } from "@/lib/attachments";
import { ImageLightbox } from "../ImageLightbox";
import { Dialog, DialogBody } from "../ui/Dialog";
import { useAttachments } from "@/lib/hooks/useAttachments";
import type { CurrentUser } from "@/lib/hooks/useCurrentUser";

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), back: vi.fn(), refresh: vi.fn() }),
}));

const noop = () => {};

/** The lightbox reads `kind`, `url`, `renditions` and `posterUrl` off an
 *  attachment and ignores the rest, so the fixtures carry only those. */
const img = (...urls: string[]) =>
  urls.map(
    (url, i) =>
      ({ id: i + 1, kind: "image", status: "ready", url, renditions: null }) as unknown as Ready<Attachment>,
  );

const vid = (url: string, posterUrl: string | null = null) =>
  ({
    id: url, kind: "video", status: "ready", url, posterUrl,
    filename: "klip.mp4", renditions: null,
  }) as unknown as Ready<Attachment>;

/** The lightbox portals to `document.body`, not into RTL's container. */
const shown = () => document.querySelector("img.object-contain")!.getAttribute("src");

function renderLightbox(sidebar: React.ReactNode) {
  const onClose = vi.fn();
  render(
    <ImageLightbox
      items={img("/en.png", "/to.png")}
      initialIndex={0}
      onClose={onClose}
      sidebar={sidebar}
    />,
  );
  return { onClose };
}

/**
 * THE ARROW KEYS ARE NOT THE REGISTRY'S, AND THEY ARE NOT UNCONDITIONAL EITHER
 *
 * `useEscapeLayer` decides Escape, and gating the ARROWS on the UNSCOPED
 * question — "is anything at all drawn over me" — was a bug of its own: the
 * `z-[200]` profile card, opened by resting the pointer on a name in this
 * lightbox's own sidebar, answered yes and killed image navigation while it
 * sat there, over a card that ignores arrows entirely.
 *
 * What is pinned HERE is everything else that can already have spoken for an
 * arrow. This listener is on `document`, and the sidebar the lightbox renders
 * holds a comment composer, a `Dialog`'s confirmations, and — through
 * `CommentItem` — a SECOND lightbox of its own.
 */
describe("ImageLightbox arrow keys", () => {
  it("navigates on an arrow that is nobody else's", () => {
    renderLightbox(<div>sidebar</div>);
    expect(shown()).toBe("/en.png");

    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(shown()).toBe("/to.png");
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expect(shown()).toBe("/en.png");
  });

  it("leaves the caret alone in a contentEditable composer in its own sidebar", () => {
    renderLightbox(
      <div contentEditable data-testid="composer" suppressContentEditableWarning />,
    );
    const composer = document.querySelector('[data-testid="composer"]')!;

    // Asserted after EACH key: with two images, a Right and a Left cancel out
    // and would pass with no guard at all.
    fireEvent.keyDown(composer, { key: "ArrowRight" });
    expect(shown()).toBe("/en.png");
    fireEvent.keyDown(composer, { key: "ArrowLeft" });
    expect(shown()).toBe("/en.png");
  });

  it("leaves it alone in a form control too — a field in a Dialog opened over it", () => {
    renderLightbox(
      <>
        <input data-testid="titel" />
        <textarea data-testid="tekst" />
      </>,
    );

    fireEvent.keyDown(document.querySelector('[data-testid="titel"]')!, { key: "ArrowRight" });
    expect(shown()).toBe("/en.png");
    fireEvent.keyDown(document.querySelector('[data-testid="tekst"]')!, { key: "ArrowRight" });
    expect(shown()).toBe("/en.png");
  });

  /**
   * A `Dialog` opened from the sidebar autofocuses its first focusable, which
   * is a `<button>` in every confirmation this app has — neither editable nor
   * `defaultPrevented`, so the two guards above let the arrow through and the
   * image the reader was being asked about changed underneath the question.
   */
  it("stands down for a Dialog opened inside it, on a target that is no field", () => {
    renderLightbox(
      <Dialog open onClose={() => {}} label="Slet kommentar?">
        <DialogBody>
          <button data-testid="slet">Slet</button>
        </DialogBody>
      </Dialog>,
    );

    fireEvent.keyDown(document.querySelector('[data-testid="slet"]')!, { key: "ArrowRight" });
    expect(shown()).toBe("/en.png");
    fireEvent.keyDown(document.querySelector('[data-testid="slet"]')!, { key: "ArrowLeft" });
    expect(shown()).toBe("/en.png");
  });

  /**
   * The `useDismissable` shape: a capture-phase listener answers first and says
   * so with `preventDefault()`. Escape already honoured that; the arrows did
   * not, so a dropdown navigated with them moved the image behind it as well.
   */
  it("honours an arrow something else has already answered", () => {
    renderLightbox(<div>sidebar</div>);
    const eat = (e: KeyboardEvent) => {
      if (e.key === "ArrowRight") e.preventDefault();
    };
    document.addEventListener("keydown", eat, true);
    try {
      fireEvent.keyDown(document, { key: "ArrowRight" });
      expect(shown()).toBe("/en.png");
    } finally {
      document.removeEventListener("keydown", eat, true);
    }
  });

  /**
   * TWO LIGHTBOXES, ONE ARROW — AND CONTAINMENT CANNOT TELL THEM APART
   *
   * The sidebar renders `CommentThread` → `CommentItem`, and clicking an image
   * on a comment opens that comment's OWN `ImageLightbox`. Both portal their
   * panel to `document.body`, so the inner panel is not a DOM descendant of the
   * outer and `hasLayerInside` — the containment guard above — says no. Both
   * handlers acted on the same ArrowRight, and closing the inner one left the
   * outer showing an image the reader had never navigated to.
   *
   * Escape was always fine: the equal-rank tie-break already picks the
   * later-registered inner one. `isTopmost("rank")` asks the arrows that same
   * peer question, and only that one — widening it to `"all"` would bring back
   * the hover card this whole file is about.
   */
  it("leaves the arrows to the inner lightbox opened from its own sidebar", () => {
    // `onClose` is hoisted out of the render deliberately. An inline one is a
    // new identity on every render, which re-subscribes the OUTER listener
    // when the inner opens and quietly moves it to the back of the document's
    // handler list — so the inner would answer first by accident, and the test
    // would pass with no gate at all. Stable props are the real shape, and the
    // one where the outer listener genuinely runs first.
    function Nested() {
      const [inner, setInner] = useState(false);
      return (
        <ImageLightbox
          items={img("/ydre-en.png", "/ydre-to.png")}
          initialIndex={0}
          onClose={noop}
          sidebar={
            <>
              <button data-testid="aabn" onClick={() => setInner(true)}>
                kommentarbillede
              </button>
              {inner && (
                <ImageLightbox
                  items={img("/indre-en.png", "/indre-to.png")}
                  initialIndex={0}
                  onClose={() => setInner(false)}
                  sidebar={<div>kommentaren</div>}
                />
              )}
            </>
          }
        />
      );
    }
    render(<Nested />);

    // Portals append in mount order, so [0] is the outer panel's image.
    const panes = () =>
      Array.from(document.querySelectorAll("img.object-contain")).map((n) =>
        n.getAttribute("src"),
      );
    expect(panes()).toEqual(["/ydre-en.png"]);

    fireEvent.click(document.querySelector('[data-testid="aabn"]')!);
    expect(panes()).toEqual(["/ydre-en.png", "/indre-en.png"]);

    // One keystroke moves ONE of them — the one the reader is looking at.
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(panes()).toEqual(["/ydre-en.png", "/indre-to.png"]);
    fireEvent.keyDown(document, { key: "ArrowLeft" });
    expect(panes()).toEqual(["/ydre-en.png", "/indre-en.png"]);

    // And the outer one has its arrows back once the inner is gone.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(panes()).toEqual(["/ydre-en.png"]);
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(panes()).toEqual(["/ydre-to.png"]);
  });
});

/**
 * THE COMMENT BOX IN ITS OWN SIDEBAR ANSWERS ESCAPE FIRST
 *
 * `PostPanel`'s `RichTextInput` was the one composer in this app rendered
 * INSIDE the surface Escape would otherwise close, and the one that got no
 * `onEscape` — so the key fell through to the listener above, whose Escape
 * branch (unlike its arrow branch) never asks `isEditableTarget`, and the
 * lightbox came down mid-sentence. The OSO-434 changelog promises "Escape
 * afbryder et svar uden også at lukke billedet bag det"; this is the call
 * site that made that untrue.
 */
describe("ImageLightbox comment box", () => {
  const ME: CurrentUser = {
    id: 10,
    username: "10",
    name: "Test Bruger",
    avatar_template: "https://example.com/avatar.png",
  };

  const POST = {
    id: 1,
    group: { id: 1, name: "Test Group", slug: "test-group" },
    author: {
      id: 10,
      name: "Test Bruger",
      avatar: {
        small: "https://example.com/s.png",
        medium: "https://example.com/avatar.png",
        large: "https://example.com/l.png",
      },
    },
    authorAffiliation: null,
    isAnonymous: false,
    anonymousAuthorRef: null,
    title: "Et opslag",
    bodyHtml: "",
    excerpt: "Et opslag",
    attachments: [],
    polls: [],
    createdAt: new Date().toISOString(),
    bumpedAt: new Date().toISOString(),
    editedAt: null,
    replyCount: 0,
    reactions: { counts: [], mine: null },
    comments: [],
    isPinned: false,
    isBookmarked: false,
    // OSO-622: null mark + zero unread = the quiet default every card starts in.
    viewerLastSeenAt: null,
    unreadCommentCount: 0,
    broadcast: null,
    can: {
      edit: false,
      delete: false,
      hide: false,
      unhide: false,
      react: true,
      comment: true,
      flag: false,
    },
    permalink: "/grupper/test-group/opslag/1",
    // Ids on the wire are branded (`EntityId<"post">`), so a literal takes the
    // same double cast the other v1 fixtures in this suite use.
  } as unknown as V1PostCard;

  function renderWithPanel(initialText = "halvfærdig kommentar") {
    const onClose = vi.fn();
    // The panel is the DEFAULT sidebar, so it is reached by passing the post
    // props — not by handing `sidebar` a stand-in, which would pin nothing
    // about the call site this is here for.
    function Harness() {
      const [text, setText] = useState(initialText);
      const files = useAttachments({ type: "group", id: 1 });
      return (
        <ImageLightbox
          items={img("/en.png", "/to.png")}
          initialIndex={0}
          onClose={onClose}
          post={POST}
          mine={[]}
          reactionCounts={[]}
          onReact={noop}
          comments={[]}
          replyCount={0}
          currentUser={ME}
          commentText={text}
          setCommentText={setText}
          onSubmitComment={noop}
          isSubmittingComment={false}
          commentFiles={files}
          commentAnonymous={false}
          setCommentAnonymous={noop}
          canSubmitComment={text.trim().length > 0}
          anonymousAllowed={false}
        />
      );
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness />
      </QueryClientProvider>,
    );
    const box = document.querySelector('[role="textbox"]');
    expect(box).not.toBeNull();
    return { onClose, box: box as HTMLElement };
  }

  it("keeps the card's new comments lit beside the picture (OSO-633)", () => {
    const comment = {
      id: 101,
      parentId: null,
      author: { id: 20, name: "Bruger 101", avatar: { small: "", medium: "", large: "" } },
      authorAffiliation: null,
      isAnonymous: false,
      anonymousAuthorRef: null,
      bodyHtml: "<p>Kommentar 101</p>",
      dismissedLinkPreviewUrl: null,
      attachments: [],
      createdAt: new Date().toISOString(),
      publishedAt: new Date().toISOString(),
      editedAt: null,
      reactions: { counts: [], mine: null },
      replyCount: 0,
      isHidden: false,
      can: { edit: false, delete: false, hide: false, unhide: false, react: false, reply: false, flag: false },
    } as unknown as V1PostCard["comments"][number];
    function Harness() {
      const files = useAttachments({ type: "group", id: 1 });
      return (
        <ImageLightbox
          items={img("/en.png")}
          initialIndex={0}
          onClose={noop}
          post={POST}
          mine={[]}
          reactionCounts={[]}
          onReact={noop}
          comments={[comment]}
          replyCount={1}
          currentUser={ME}
          commentText=""
          setCommentText={noop}
          onSubmitComment={noop}
          isSubmittingComment={false}
          commentFiles={files}
          commentAnonymous={false}
          setCommentAnonymous={noop}
          canSubmitComment={false}
          anonymousAllowed={false}
          unreadIds={new Set([101])}
        />
      );
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness />
      </QueryClientProvider>,
    );
    const lit = [...document.querySelectorAll(".bg-highlight-muted")];
    expect(lit).toHaveLength(1);
    expect(lit[0]!.textContent).toContain("Kommentar 101");
  });

  it("keeps the image open on the Escape that leaves the comment, and closes on the next", () => {
    const { onClose, box } = renderWithPanel();

    const blurred = vi.spyOn(box, "blur");
    fireEvent.keyDown(box, { key: "Escape" });

    // The surface the reply was written in stays — and the reply is stepped
    // out of rather than discarded, as `onCancel` does at the two other call
    // sites (the composer goes, its `useDraft` text does not).
    expect(onClose).not.toHaveBeenCalled();
    expect(shown()).toBe("/en.png");
    expect(blurred).toHaveBeenCalled();

    // With the caret out of the box, the key is the lightbox's again.
    fireEvent.keyDown(document, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  // The button used to look the box up by an `id` nothing in the tree set, so
  // it resolved to `null` and the click did nothing at all (OSO-474).
  it("puts the caret in the comment box when \"Kommenter\" is clicked", () => {
    const { box } = renderWithPanel();

    const focused = vi.spyOn(box, "focus");
    const button = Array.from(document.querySelectorAll("button")).find(
      (b) => b.textContent?.trim() === "Kommenter",
    );
    expect(button).toBeDefined();

    fireEvent.click(button!);
    expect(focused).toHaveBeenCalled();
  });

  // OSO-534: Cmd/Ctrl+Enter was the ONLY way to submit this box, and a touch
  // device has neither key — so a comment typed here could not be sent at all.
  // Same defect OSO-321 fixed under events; this composer was not in that pass.
  const sendButton = () =>
    Array.from(document.querySelectorAll("button")).find(
      (b) => b.getAttribute("aria-label") === "Send kommentar",
    );

  it("offers a send button, the only way to submit on a touch device", () => {
    renderWithPanel();

    expect(sendButton()).toBeDefined();
    expect(sendButton()!.getAttribute("type")).toBe("submit");
  });

  // OSO-542: the hint is wired to the composer's text, not just to focus. With
  // no `value` it fell back to the focus-only path, which retires itself after
  // three uses — so the box stayed hintless for anyone who had used the
  // shortcut before, which is every reporter who noticed it was missing.
  it("drives the hint from the composer's text, not focus alone", () => {
    renderWithPanel("to\nlinjer");

    const hint = Array.from(document.querySelectorAll("p")).find((el) =>
      el.textContent?.includes("laver linjeskift"),
    );
    expect(hint).toBeDefined();
    // The linebreak branch shows outright; the focus branch would be collapsed
    // behind `group-focus-within`.
    // The hint opens through its wrapper (a grid row, 0fr → 1fr).
    const wrapper = hint!.parentElement!;
    expect(wrapper.className).toContain("grid-rows-[1fr]");
    expect(wrapper.className).not.toContain("group-focus-within");
  });

  it("disables it once there is nothing left to send", () => {
    const { box } = renderWithPanel();

    // The harness starts with a half-written comment.
    expect(sendButton()!.hasAttribute("disabled")).toBe(false);

    box.textContent = "";
    fireEvent.input(box);

    expect(sendButton()!.hasAttribute("disabled")).toBe(true);
  });
});

describe("ImageLightbox — video (OSO-493)", () => {
  it("plays a clip in place instead of sending it somewhere else", () => {
    render(
      <ImageLightbox
        items={[vid("/klip.mp4", "/still.jpg")]}
        initialIndex={0}
        onClose={noop}
        sidebar={<div />}
      />,
    );

    const video = document.querySelector("video");
    expect(video).not.toBeNull();
    expect(video!.getAttribute("poster")).toBe("/still.jpg");
    expect(document.querySelector("img.object-contain")).toBeNull();
  });

  it("shows the 2048 px rendition, not the original bytes (OSO-922)", () => {
    const photo = {
      ...img("/full.jpg")[0],
      renditions: { thumb: "/thumb.jpg", grid: "/card.jpg", display: "/cover.jpg" },
    } as Ready<Attachment>;
    render(<ImageLightbox items={[photo]} initialIndex={0} onClose={noop} sidebar={<div />} />);

    expect(shown()).toBe("/cover.jpg");
  });

  it("pages between a photo and a clip on one set of indices", () => {
    render(
      <ImageLightbox
        items={[...img("/foto.png"), vid("/klip.mp4")]}
        initialIndex={0}
        onClose={noop}
        sidebar={<div />}
      />,
    );

    expect(shown()).toBe("/foto.png");
    expect(document.querySelector("video")).toBeNull();

    fireEvent.keyDown(document, { key: "ArrowRight" });

    // A clip among the photos used to shift every index after it (OSO-477).
    expect(document.querySelector("video")).not.toBeNull();
    expect(document.querySelector("img.object-contain")).toBeNull();
  });

  it("keys the player by attachment, so paging away unmounts it", () => {
    // Swapping `src` on one <video> leaves the clip you just left playing over
    // the next one; unmounting is what actually stops the audio.
    render(
      <ImageLightbox
        items={[vid("/en.mp4"), vid("/to.mp4")]}
        initialIndex={0}
        onClose={noop}
        sidebar={<div />}
      />,
    );
    const first = document.querySelector("video");
    expect(first).not.toBeNull();

    fireEvent.keyDown(document, { key: "ArrowRight" });

    const second = document.querySelector("video");
    expect(second).not.toBeNull();
    expect(second).not.toBe(first);
  });
});

/**
 * OSO-639. 494 lines and not one ARIA attribute. The overlay was a plain
 * `div`: no role, no name, nothing behind it hidden. Focus stayed on the
 * button that opened it, so all five measured tab stops were OUTSIDE the
 * overlay, in the page under the 70% black backdrop. And every control — two
 * closes, prev, next, the mobile dots (a `<button>` with no content at all)
 * and the desktop thumbnails (whose `<img>` is `alt=""`) — read as bare
 * "knap".
 *
 * The keyboard logic is NOT what changed, and the suite above is what says so:
 * those tests pin the four guards the arrows and Escape are tuned against, and
 * they run unmodified.
 */
describe("ImageLightbox announces itself", () => {
  const lightbox = () => document.querySelector('[role="dialog"][aria-label="Billedvisning"]');

  it("is a named modal dialog", () => {
    renderLightbox(null);

    const panel = lightbox();
    expect(panel).not.toBeNull();
    expect(panel!.getAttribute("aria-modal")).toBe("true");
  });

  it("names every control, including the ones with no content", () => {
    renderLightbox(null);
    const panel = lightbox()!;

    const unnamed = [...panel.querySelectorAll("button")].filter(
      (b) => !b.getAttribute("aria-label") && !b.textContent?.trim(),
    );
    expect(
      unnamed.length,
      `${unnamed.length} control(s) still read as a bare "knap"`,
    ).toBe(0);

    // The two-image fixture: prev/next, two dots, two thumbnails, two closes.
    expect(panel.querySelectorAll('[aria-label="Luk billedvisning"]').length).toBeGreaterThan(0);
    expect(panel.querySelector('[aria-label="Forrige billede"]')).not.toBeNull();
    expect(panel.querySelector('[aria-label="Næste billede"]')).not.toBeNull();
    expect(panel.querySelectorAll('[aria-label="Vis billede 1 af 2"]').length).toBe(2);
  });

  it("says which image the strip is on", () => {
    renderLightbox(null);
    const panel = lightbox()!;

    const first = panel.querySelectorAll('[aria-label="Vis billede 1 af 2"]');
    const second = panel.querySelectorAll('[aria-label="Vis billede 2 af 2"]');
    for (const b of first) expect(b.getAttribute("aria-current")).toBe("true");
    for (const b of second) expect(b.getAttribute("aria-current")).toBe("false");
  });

  it("drops the \"1 / 2\" and the dots for a conversation's, keeping the strip (OSO-1445)", () => {
    render(<ImageLightbox items={img("/en.png", "/to.png")} initialIndex={0} onClose={noop} sidebar={null} counter={false} />);
    const panel = lightbox()!;

    expect(panel.textContent).not.toContain("1 / 2");
    // The desktop strip's thumbnail alone: the phone's dot is gone with the counter.
    expect(panel.querySelectorAll('[aria-label="Vis billede 1 af 2"]').length).toBe(1);
  });

  it("scrolls the desktop strip to the picture shown, on open and on paging (OSO-1447)", () => {
    const scrolled: string[] = [];
    const spy = vi.fn(function (this: HTMLElement) {
      scrolled.push(this.getAttribute("aria-label")!);
    });
    HTMLElement.prototype.scrollIntoView = spy;
    try {
      render(<ImageLightbox items={img("/en.png", "/to.png", "/tre.png")} initialIndex={1} onClose={noop} sidebar={null} counter={false} />);
      expect(scrolled).toEqual(["Vis billede 2 af 3"]);
      expect(spy).toHaveBeenLastCalledWith({ inline: "nearest", block: "nearest" });
      fireEvent.keyDown(document, { key: "ArrowRight" });
      expect(scrolled).toEqual(["Vis billede 2 af 3", "Vis billede 3 af 3"]);
    } finally {
      delete (HTMLElement.prototype as Partial<HTMLElement>).scrollIntoView;
    }
  });

  it("still says the position to a screen reader without the counter (OSO-1445)", () => {
    render(<ImageLightbox items={img("/en.png", "/to.png")} initialIndex={0} onClose={noop} sidebar={null} counter={false} />);
    const live = lightbox()!.querySelector('[aria-live="polite"]')!;

    expect(live.textContent).toBe("Billede 1 af 2");
    fireEvent.keyDown(document, { key: "ArrowRight" });
    expect(live.textContent).toBe("Billede 2 af 2");
  });

  it("moves focus into the overlay rather than leaving it on the trigger", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    renderLightbox(null);

    expect(lightbox()!.contains(document.activeElement)).toBe(true);
    expect(document.activeElement).not.toBe(trigger);
    trigger.remove();
  });

  /**
   * The half the audit called out separately: Escape already closed the
   * lightbox, but focus was not returned to whatever opened it.
   */
  it("returns focus to the trigger when it closes", () => {
    const trigger = document.createElement("button");
    document.body.appendChild(trigger);
    trigger.focus();

    function Harness() {
      const [open, setOpen] = useState(true);
      return open ? (
        <ImageLightbox items={img("/en.png")} initialIndex={0} onClose={() => setOpen(false)} sidebar={null} />
      ) : null;
    }
    render(<Harness />);
    expect(lightbox()).not.toBeNull();

    fireEvent.keyDown(document, { key: "Escape" });

    expect(lightbox()).toBeNull();
    expect(document.activeElement).toBe(trigger);
    trigger.remove();
  });
});

describe("ImageLightbox and a picture's description (OSO-1339)", () => {
  it("reads the uploader's description as the picture's alt, and nothing without one", () => {
    const [described, plain] = img("/en.png", "/to.png");
    render(
      <ImageLightbox
        items={[{ ...described!, altText: "En kat i et vindue" }, { ...plain!, altText: null }]}
        initialIndex={0}
        onClose={noop}
        sidebar={null}
      />,
    );
    expect(document.querySelector("img.object-contain")).toHaveAttribute("alt", "En kat i et vindue");
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "ArrowRight" });
    expect(document.querySelector("img.object-contain")).toHaveAttribute("alt", "");
  });
});

import { describe, it, expect } from "vitest";
import { editorSurfaces as surfaces, editorTags, readSurface, stripComments } from "./richTextInputSources";

/**
 * WHAT YOU TYPE IS THE SIZE OF WHAT YOU POST (OSO-629)
 *
 * The body of a post or comment is drawn at `--content-font-size` — 15px on a
 * phone, 16px from `sm` up (OSO-584 §4) — exposed as the `text-content`
 * utility. The surfaces you TYPE that body into used to hardcode their own
 * size (`text-sm`, `text-base`), so on desktop you typed at 14px against a
 * 16px result. And size is only half of it: `text-content` sets font-size
 * ONLY, so a composer that names no `leading-*` silently falls back to the
 * preflight 1.5 — which happens to be what the comment body renders at, but
 * only by accident. Every composer therefore names its leading explicitly,
 * matched to its destination (`leading-normal` for comments per CommentItem,
 * `leading-relaxed` for posts per PostCard).
 *
 * A SOURCE TEST, DELIBERATELY. The mismatch is not a rendering failure — every
 * one of those fields renders perfectly at the wrong size, and jsdom has no
 * layout, so a render test could assert the class is present but never that it
 * is the RIGHT one. What actually needs holding is "no editable content
 * surface names its own size", and that is a property of the source.
 *
 * THE FILE SET IS DERIVED, NOT LISTED. The first version of this test named
 * the five files its PR touched, which is how `PostCommentForm` — the
 * highest-traffic comment box of all — shipped with the very bug the test
 * exists to catch, green the whole time. A test whose scope is a list somebody
 * typed only ever checks what that person already knew. Every file that
 * renders a `<RichTextInput` is found by scanning (the same move
 * pageLimits.test.ts and e2e-port-legacy-surface.test.ts make), so a new
 * composer is guarded the moment it exists — or must buy an explicit
 * exemption below. The scan itself lives in `richTextInputSources.ts`,
 * shared with the accessible-name test that holds the same shape.
 */

const CONTENT_SIZE = "text-content";

/**
 * Composers whose DESTINATION does not render at `--content-font-size`, so
 * matching the destination — the actual OSO-629 principle — means NOT using
 * `text-content`: moving only the composer would introduce exactly the
 * mismatch this file exists to prevent. Each entry carries the render site
 * that justifies it; if that site ever converts, delete the exemption and
 * this test will insist the composer follows.
 *
 * `RichTextInput.tsx` needs no entry: it DEFINES the component and never
 * renders one (`forwardRef<RichTextInputHandle...` fails the tag lookahead),
 * so the scan does not return it.
 */
const EXEMPT: Record<string, string> = {
  // The event page draws the description at `text-sm`
  // (app/begivenheder/[id]/EventDetailClient.tsx:367, the `<p>` in the
  // "Detaljer" card), so the description field matches at `text-sm`. PR #355
  // left this file UNexempted because it could not establish where the
  // description renders — that render site is the answer.
  "components/EventComposer.tsx":
    "event description renders at text-sm in EventDetailClient.tsx:367",
  // The FAQ's answers sit under that description, in a `text-sm` card
  // (EventDetailClient.tsx, `<EventFaq className="text-sm">`), OSO-1227.
  "components/EventFaqEditor.tsx":
    "event FAQ answers render at text-sm in EventDetailClient.tsx",
  // A sent message's bubble is drawn at `text-sm` (MessageBubble.tsx, the
  // bubble body) — the DM surface is deliberately denser than post bodies —
  // so the DM composer and the in-place message editor match at `text-sm`.
  "app/beskeder/MessageComposer.tsx":
    "message bubbles render at text-sm in MessageBubble",
  "app/beskeder/MessageBubble.tsx":
    "the in-place editor edits a bubble that renders at text-sm",
  // The group description (an editor since OSO-1226) renders at `text-sm`
  // in the "Om" card (GroupInfoSidebar.tsx) and the welcome card.
  "app/grupper/[slug]/admin/indstillinger/SettingsBody.tsx":
    "group description renders at text-sm in GroupInfoSidebar.tsx",
  // A card under Om (OSO-594) renders at `text-sm` beside it, through the
  // same GroupDescription, so its dialog's editor matches at `text-sm`.
  "components/SidebarCardDialog.tsx":
    "a card under Om renders at text-sm in GroupInfoSidebar.tsx",
};


describe("the composer is the size of the post", () => {
  it("the scan still finds the composers it exists for", () => {
    // If the scanner breaks — a rename, a move — every per-file test below
    // vanishes silently. These two are the surfaces OSO-629 was reported on,
    // and nine is what the scan found when the hand-typed list held five.
    expect(surfaces).toContain("components/PostCommentForm.tsx");
    expect(surfaces).toContain("components/CommentComposer.tsx");
    expect(surfaces.length).toBeGreaterThanOrEqual(9);
  });

  for (const file of surfaces.filter((f) => !(f in EXEMPT))) {
    it(`${file} sizes its editor from --content-font-size, with explicit leading`, () => {
      const source = readSurface(file);
      for (const editor of editorTags(source, file)) {
        expect(editor.includes(CONTENT_SIZE), `${file}: an editor does not wear ${CONTENT_SIZE}`).toBe(true);
        expect(
          /\bleading-[\w[]/.test(editor),
          `${file}: an editor names no leading-* — it would fall to the preflight default, not its destination's`,
        ).toBe(true);
        expect(
          /\btext-(xs|sm|base|lg)\b/.test(editor),
          `${file}: an editor still carries a fixed Tailwind text size`,
        ).toBe(false);
      }
    });
  }

  /**
   * THE EXEMPTIONS STAY HONEST. An exemption for a file that no longer exists
   * — or no longer renders an editor — is one nobody will ever revisit, and it
   * would silently excuse a future file of the same name. And one whose file
   * has since adopted `text-content` is stale cover: it must fail until it is
   * deleted, so the full assertions above take over.
   */
  for (const [file, reason] of Object.entries(EXEMPT)) {
    it(`${file} is exempt (${reason}) — and stays that way honestly`, () => {
      expect(surfaces, `${file} is exempted but the scan finds no such editor file`).toContain(file);
      const source = readSurface(file);
      const editors = editorTags(source, file);
      expect(editors.length, `${file} no longer renders <RichTextInput> — drop the exemption`).toBeGreaterThan(0);
      for (const editor of editors) {
        // The day one of these converts to `text-content`, the exemption is
        // stale: delete it above so the full assertions apply.
        expect(
          editor.includes(CONTENT_SIZE),
          `${file}: uses ${CONTENT_SIZE} but is still on the exemption list`,
        ).toBe(false);
      }
    });
  }
});

/**
 * THE THUMBNAIL IS THE COVER (OSO-632). Both branches — the image and the
 * placeholder a group with no cover gets — and the loading skeleton too: a
 * fixed height on any of them puts two different card heights in one grid
 * (the skeleton's `h-32` made the grid jump on load and dragged the
 * infinite-scroll sentinel with it).
 */
describe("the group card's thumbnail keeps the cover's ratio", () => {
  /**
   * Fixed heights this bug has NOT shipped as. Counting occurrences of the
   * one literal that DID ship (`h-32`) proved porous: it matched inside
   * `min-h-32`, and missed `h-28`/`h-36`/`h-[128px]` — the exact values
   * lib/coverAspect.ts records as previously shipped. So instead every
   * `h-<number>`/`h-[...]` in the file must be on its allowlist.
   */
  const cases: { file: string; interpolations: number; allowedHeights: string[] }[] = [
    // one `${COVER_ASPECT_CLASS}` on the image, one on the placeholder
    { file: "components/GroupCard.tsx", interpolations: 2, allowedHeights: [] },
  ];

  for (const { file, interpolations, allowedHeights } of cases) {
    it(`${file} takes the cover's shape from COVER_ASPECT_CLASS, never a fixed height`, () => {
      const source = stripComments(readSurface(file));
      // Template INTERPOLATIONS, not raw string occurrences: the import line
      // and the comments mentioning the constant used to inflate the count.
      const uses = source.match(/\$\{COVER_ASPECT_CLASS\}/g) ?? [];
      expect(uses.length, `${file}: every cover-shaped frame goes through the constant`).toBe(interpolations);
      const heights = (source.match(/\bh-(?:\d[\w.]*|\[[^\]]*\])/g) ?? []).filter(
        (h) => !allowedHeights.includes(h),
      );
      expect(heights, `${file}: a fixed height is back on a cover-shaped frame`).toEqual([]);
    });
  }
});

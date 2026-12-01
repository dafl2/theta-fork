import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";
import { editorSurfaces as surfaces, editorTags, readSurface } from "./richTextInputSources";
import { RichTextInput } from "../RichTextInput";

/**
 * EVERY COMPOSER HAS A NAME (OSO-640)
 *
 * `RichTextInput` renders a `contenteditable` with `role="textbox"`. Its
 * visible placeholder is drawn by CSS —
 * `.theta-rich-text-input::before { content: attr(data-placeholder) }`
 * (globals.css) — so it is decoration, not text, and a `role="textbox"` div is
 * not a plain text field whose `placeholder` a screen reader would fall back
 * to anyway. Every one of them was therefore unnamed: axe counted 29 nodes on
 * `aria-input-field-name`, 20 of them on `/feed` — one per post's comment box
 * — and Chromium's own accessibility tree listed 20 textboxes with an empty
 * name (docs/a11y/2026-09-08-audit.md §3.4).
 *
 * TWO TESTS, because neither is enough alone. The render test holds the
 * component's end of the contract — that the prop actually becomes the
 * accessible name — and the source scan holds every caller's, which is the
 * half that rots: a new composer added next month is exactly the case a
 * hand-typed list of call sites would miss. The scan is shared with
 * `contentTextSize.test.tsx`; see `richTextInputSources.ts`.
 */
describe("the editor takes its accessible name from the prop", () => {
  /** The editor's mention autocomplete is a `useQuery`, so it needs a client. */
  function renderInput(ui: ReactElement) {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(<QueryClientProvider client={qc}>{ui}</QueryClientProvider>);
  }

  it("names the textbox, where the placeholder cannot", () => {
    renderInput(
      <RichTextInput
        value=""
        onChange={() => {}}
        ariaLabel="Skriv en kommentar"
        placeholder="Skriv en kommentar..."
      />,
    );

    expect(screen.getByRole("textbox", { name: "Skriv en kommentar" })).toBeDefined();
  });

  it("leaves the textbox unnamed when nothing is passed, rather than inventing one", () => {
    // Guards against a well-meant fallback to `placeholder`: it would satisfy
    // axe while naming the field after decoration, and would silently excuse
    // every caller the scan below exists to catch.
    renderInput(<RichTextInput value="" onChange={() => {}} placeholder="Skriv en kommentar..." />);

    expect(screen.getByRole("textbox").getAttribute("aria-label")).toBeNull();
  });
});

describe("every composer in the tree passes one", () => {
  it("the scan still finds the composers it exists for", () => {
    // If the scanner breaks — a rename, a move — every per-file test below
    // vanishes silently.
    expect(surfaces).toContain("components/PostCommentForm.tsx");
    expect(surfaces).toContain("app/beskeder/MessageComposer.tsx");
    expect(surfaces.length).toBeGreaterThanOrEqual(9);
  });

  for (const file of surfaces) {
    it(`${file} gives its editor an accessible name`, () => {
      for (const editor of editorTags(readSurface(file), file)) {
        expect(
          /\bariaLabel=/.test(editor),
          `${file}: an editor passes no ariaLabel — it renders as an unnamed textbox`,
        ).toBe(true);
      }
    });
  }
});

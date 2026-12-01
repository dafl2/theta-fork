import { describe, it, expect, vi, beforeAll, afterAll, afterEach } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { http, HttpResponse } from "msw";
import { setupServer } from "msw/node";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { InlineComposer } from "../InlineComposer";

/** OSO-869: the channel's one-line box — Enter posts, "+" hands over to the full composer. */
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: { id: 1, name: "Ida" } }) }));

const posted: unknown[] = [];
const server = setupServer(
  http.post("/api/v1/groups/:ref/posts", async ({ request }) => {
    posted.push(await request.json());
    return HttpResponse.json({ data: { id: 9 }, meta: { requestId: "r" } }, { status: 201 });
  }),
  http.get("/api/v1/groups/:ref", () =>
    HttpResponse.json({ data: { id: 1, slug: "haven", name: "Haven", can: { moderate: false } }, meta: { requestId: "r" } }),
  ),
);
beforeAll(() => server.listen({ onUnhandledRequest: "bypass" }));
afterEach(() => {
  server.resetHandlers();
  posted.length = 0;
  localStorage.clear();
  vi.unstubAllGlobals();
});
afterAll(() => server.close());

function setup(openWith = vi.fn()) {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <InlineComposer groupId={1} groupSlug="haven" groupName="Haven" openWith={openWith} draftLine={undefined} />
    </QueryClientProvider>,
  );
  const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
  const type = (text: string) => {
    editor.textContent = text;
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.input(editor);
  };
  return { editor, type, openWith };
}

describe("InlineComposer", () => {
  it("posts plain text on Enter and empties the box", async () => {
    const { editor, type } = setup();
    type("Hej alle sammen");
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ bodyMarkdown: "Hej alle sammen", attachments: [], isAnonymous: false });
    await waitFor(() => expect(editor.textContent).toBe(""));
  });

  it("hands the text to the full composer on '+', and empties itself", () => {
    const { editor, type, openWith } = setup();
    type("Et billede kommer");
    fireEvent.click(screen.getByRole("button", { name: "Billeder, afstemning og mere" }));
    expect(openWith).toHaveBeenCalledWith("Et billede kommer", undefined);
    expect(posted).toHaveLength(0);
    expect(editor.textContent).toBe("");
  });

  // The box's `value` is display text; a chip there reads "@Bo Bendtsen".
  // Posting that tagged nobody — the post must carry the chip as `@[id]`.
  it("posts a picked mention as @[id], not as its display name", async () => {
    const { editor } = setup();
    editor.innerHTML = 'Hej <span class="theta-mention" data-user-id="292" contenteditable="false">@Bo Bendtsen</span> ';
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.input(editor);
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ bodyMarkdown: "Hej @[292]" });
  });

  // It writes a post, so a pasted list stays a list (OSO-1226).
  it("keeps a pasted list as a post's list", async () => {
    const { editor, type } = setup();
    type("Intro");
    fireEvent.paste(editor, {
      clipboardData: {
        getData: (kind: string) => (kind === "text/html" ? "<ul><li>a</li><li>b</li></ul>" : "a\nb"),
        files: [],
        items: [],
      },
    });
    fireEvent.keyDown(editor, { key: "Enter" });
    await waitFor(() => expect(posted).toHaveLength(1));
    expect(posted[0]).toMatchObject({ bodyMarkdown: "Intro\n\n- a\n- b" });
  });

  it("sends nothing for an empty box", () => {
    const { editor } = setup();
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(posted).toHaveLength(0);
  });
});

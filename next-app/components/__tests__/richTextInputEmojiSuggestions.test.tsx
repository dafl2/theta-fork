import { describe, it, expect, vi, beforeEach } from "vitest";
import { useState } from "react";
import { render, fireEvent, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RichTextInput } from "../RichTextInput";
import { thetaApi } from "@/lib/api/theta";

/**
 * The composer's `:` list: the group's own emoji ranked in among the standard
 * ones with a "Gruppens" chip (OSO-1415), and "Tilføj emoji" for whoever the
 * group lets add one (OSO-1412); and a pasted `:code:` (OSO-1414).
 */
vi.mock("@/lib/api/emojis", () => ({
  getCustomEmojis: vi.fn(() =>
    Promise.resolve({ items: [{ id: 7, shortcode: "alert", url: "https://x.test/alert.png" }], hasMore: false }),
  ),
}));

vi.mock("@/lib/api/theta", () => ({
  thetaApi: {
    http: { GET: vi.fn(() => Promise.resolve({ data: { data: [], meta: {} } })) },
    group: vi.fn(),
  },
  pageOf: () => ({ items: [], hasMore: false, nextCursor: null, prevCursor: null }),
}));

const group = (over: Record<string, unknown>) => ({
  id: 42,
  slug: "os-og-data",
  name: "Os & Data",
  customEmojisEnabled: true,
  customEmojisWhoCanAdd: "admins_only",
  viewerMembership: { status: "active" },
  can: { administer: false, moderate: false },
  ...over,
});

function renderInput() {
  function Harness() {
    const [value, setValue] = useState("");
    return <RichTextInput value={value} onChange={setValue} groupId={42} />;
  }
  render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
      <Harness />
    </QueryClientProvider>,
  );
  const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
  fireEvent.focus(editor);
  return (text: string) => {
    editor.textContent = text;
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.input(editor);
  };
}

/** Each row from its `:shortcode:` on: a standard row's glyph is text too. */
const rowNames = () =>
  Array.from(document.querySelectorAll("[data-emoji-index]")).map((b) => {
    const text = b.textContent ?? "";
    return text.slice(text.indexOf(":"));
  });

beforeEach(() => {
  vi.mocked(thetaApi.group).mockReset();
});

describe("the composer's : list", () => {
  it("ranks the group's emoji among the standard ones, with its chip", async () => {
    vi.mocked(thetaApi.group).mockResolvedValue(group({}) as never);
    const type = renderInput();
    await waitFor(() => expect(thetaApi.group).toHaveBeenCalled());
    // Typed again once the group's emoji are in, as a person typing would.
    type(":al");
    await waitFor(() => expect(rowNames()).toContain(":alert:Gruppens"));
    type(":ale");
    // The standard rows come with the catalog, a download of its own.
    await waitFor(() => expect(rowNames()).toContain(":alembic:"), { timeout: 10_000 });
    const rows = rowNames();
    expect(rows.indexOf(":alert:Gruppens")).toBeLessThan(rows.indexOf(":alembic:"));
    // A plain member of an admins-only group is not offered to add one.
    expect(screen.queryByRole("link", { name: /Tilføj emoji/ })).toBeNull();
  });

  it("offers Tilføj emoji to whoever may add, even when nothing matched", async () => {
    vi.mocked(thetaApi.group).mockResolvedValue(group({ customEmojisWhoCanAdd: "members" }) as never);
    const type = renderInput();
    await waitFor(() => expect(thetaApi.group).toHaveBeenCalled());
    type(":al");
    await waitFor(() => expect(rowNames()).toContain(":alert:Gruppens"));
    const link = screen.getByRole("link", { name: /Tilføj emoji/ });
    expect(link.getAttribute("href")).toBe("/grupper/os-og-data/emojis");
    // A new tab: the title, files or poll being written are not in the draft.
    expect(link.getAttribute("target")).toBe("_blank");
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");

    type(":zzqxw");
    await waitFor(() => expect(rowNames()).toEqual([]));
    expect(screen.getByRole("link", { name: /Tilføj emoji/ })).toBeTruthy();
  });
});

describe("pasting into the composer (OSO-1414)", () => {
  it("turns a pasted :code: of the group's emoji into the emoji, and leaves an unknown one", async () => {
    vi.mocked(thetaApi.group).mockResolvedValue(group({}) as never);
    const type = renderInput();
    // The group's emoji are in once the list can offer one.
    type(":al");
    await waitFor(() => expect(rowNames()).toContain(":alert:Gruppens"));
    type("Hej ");
    const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
    fireEvent.paste(editor, {
      clipboardData: { getData: (kind: string) => (kind === "text/plain" ? ":alert: :ukendt:" : ""), files: [], items: [] },
    });
    expect(editor.querySelector("img.theta-inline-emoji")?.getAttribute("data-shortcode")).toBe("alert");
    expect(editor.textContent).toBe("Hej  :ukendt:");
  });
});

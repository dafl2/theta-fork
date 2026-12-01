import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { render, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RichTextInput } from "../RichTextInput";
import { loadEmojiCatalog } from "@/lib/standard-emojis";

/**
 * OSO-752: an Escape pressed while the emoji catalog is still downloading
 * reached `onEscape` — which, in an in-place comment edit, is `onCancel` and
 * throws the whole edit away. No `groupId`, so there are no custom emoji
 * either: the query is open but has no rows, exactly the slow-network window.
 */
vi.mock("@/lib/standard-emojis", async (importActual) => ({
  ...(await importActual<typeof import("@/lib/standard-emojis")>()),
  // Never settles: the catalog is "still loading" for the whole test.
  loadEmojiCatalog: vi.fn(() => new Promise(() => {})),
}));

describe("Escape with a :code query open", () => {
  it("closes the query without calling onEscape while the catalog is pending, and the next Escape calls it", () => {
    const onEscape = vi.fn();
    function Harness() {
      const [value, setValue] = useState("");
      return <RichTextInput value={value} onChange={setValue} onEscape={onEscape} />;
    }
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness />
      </QueryClientProvider>,
    );

    const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
    editor.textContent = "rettet kommentar :smil";
    const range = document.createRange();
    range.selectNodeContents(editor);
    range.collapse(false);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.input(editor);
    // The query opened and asked for the catalog, which has not arrived.
    expect(loadEmojiCatalog).toHaveBeenCalled();

    // keyDown AND keyUp, as a real key press: keyUp re-reads the caret, and
    // re-reading `:smil` there reopened the query the keyDown had just closed.
    expect(fireEvent.keyDown(editor, { key: "Escape" })).toBe(false);
    fireEvent.keyUp(editor, { key: "Escape" });
    expect(onEscape).not.toHaveBeenCalled();
    expect(editor.textContent).toBe("rettet kommentar :smil");

    fireEvent.keyDown(editor, { key: "Escape" });
    fireEvent.keyUp(editor, { key: "Escape" });
    expect(onEscape).toHaveBeenCalledTimes(1);
  });
});

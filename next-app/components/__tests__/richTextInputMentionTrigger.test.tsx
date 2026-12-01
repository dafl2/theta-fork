import { describe, it, expect, vi } from "vitest";
import { useState } from "react";
import { act, fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RichTextInput } from "../RichTextInput";

/**
 * A CHIP'S OWN `@` IS NOT A QUERY (review of #749, OSO-1127). Trimmed to one
 * word, "@Lisa Hansen" reads "@Lisa" — and the keyup after that Backspace
 * re-read it as "@Lisa" being typed, so the @-list opened and Enter (in the
 * messenger: send) picked somebody else.
 */
vi.mock("@/lib/hooks/useUserSearch", () => ({
  useUserSearch: (term: string) => (term ? [{ id: 7, name: "Bo Bendtsen", avatar: { small: "", medium: "", large: "" } }] : []),
}));

function Harness() {
  const [value, setValue] = useState("");
  return <RichTextInput value={value} onChange={setValue} groupId={1} />;
}

describe("the @-list after a chip", () => {
  it("stays shut when the caret sits right after a one-word chip", () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <Harness />
      </QueryClientProvider>,
    );
    const el = document.querySelector(".theta-rich-text-input") as HTMLElement;
    fireEvent.focus(el);
    // The trailing space already gone: the Backspace before this one took it.
    el.innerHTML = 'hej <span class="theta-mention" data-user-id="42" contenteditable="false">@Lisa Hansen</span>';
    const range = document.createRange();
    range.setStart(el, 2);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    act(() => {
      el.dispatchEvent(new InputEvent("beforeinput", { inputType: "deleteContentBackward", cancelable: true }));
    });
    fireEvent.keyUp(el, { key: "Backspace" });
    expect(el.textContent).toBe("hej @Lisa");
    expect(screen.queryByText("Bo Bendtsen")).toBeNull();

    // A real query still opens it.
    el.append(" @b");
    const end = document.createRange();
    end.setStart(el.lastChild!, 3);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(end);
    fireEvent.keyUp(el, { key: "b" });
    expect(screen.getByText("Bo Bendtsen")).toBeTruthy();
  });
});

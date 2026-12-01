import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { render, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { RichTextInput } from "../RichTextInput";
import { resetSubmitShortcutUsesForTests } from "@/lib/hooks/useSubmitShortcut";

/**
 * `submitOnEnter` (the channel experiment's inline composer): Enter sends and
 * Shift+Enter breaks the line, on a device with a keyboard. Everywhere else
 * (posts, comments, and since OSO-1525 the messenger) Enter stays a newline
 * and Cmd/Ctrl+Enter sends; that convention is deliberate.
 */
function typeInto(editor: HTMLElement, text: string) {
  editor.textContent = text;
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  fireEvent.input(editor);
}

function setup({ submitOnEnter, fine = true, groupId }: { submitOnEnter: boolean; fine?: boolean; groupId?: number }) {
  vi.stubGlobal("matchMedia", vi.fn(() => ({ matches: fine, addEventListener: vi.fn(), removeEventListener: vi.fn() })));
  const onSubmit = vi.fn();
  function Harness() {
    const [value, setValue] = useState("hej");
    return <RichTextInput value={value} onChange={setValue} onSubmit={onSubmit} submitOnEnter={submitOnEnter} groupId={groupId} multiline />;
  }
  render(
    <QueryClientProvider client={new QueryClient()}>
      <Harness />
    </QueryClientProvider>,
  );
  const editor = document.querySelector(".theta-rich-text-input") as HTMLElement;
  // A caret at the end, as after typing: the newline is inserted there.
  const range = document.createRange();
  range.selectNodeContents(editor);
  range.collapse(false);
  window.getSelection()!.removeAllRanges();
  window.getSelection()!.addRange(range);
  return { editor, onSubmit };
}

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  resetSubmitShortcutUsesForTests();
});

describe("submitOnEnter", () => {
  it("sends on Enter", () => {
    const { editor, onSubmit } = setup({ submitOnEnter: true });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("breaks the line on Shift+Enter instead of sending", () => {
    const { editor, onSubmit } = setup({ submitOnEnter: true });
    fireEvent.keyDown(editor, { key: "Enter", shiftKey: true });
    expect(onSubmit).not.toHaveBeenCalled();
    expect(editor.innerHTML).toContain("<br>");
  });

  it("does not send while @ suggestions are on their way in a group composer", () => {
    const { editor, onSubmit } = setup({ submitOnEnter: true, groupId: 1 });
    typeInto(editor, "hej @ni");
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("sends an @ in a composer without a group, which has no suggestions", () => {
    const { editor, onSubmit } = setup({ submitOnEnter: true });
    typeInto(editor, "tak @niels");
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("sends once when Enter is held down", () => {
    const { editor, onSubmit } = setup({ submitOnEnter: true });
    fireEvent.keyDown(editor, { key: "Enter" });
    fireEvent.keyDown(editor, { key: "Enter", repeat: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("keeps Enter a newline on a touch device, which sends with its button", () => {
    const { editor, onSubmit } = setup({ submitOnEnter: true, fine: false });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it("still sends on Ctrl+Enter", () => {
    const { editor, onSubmit } = setup({ submitOnEnter: true });
    fireEvent.keyDown(editor, { key: "Enter", ctrlKey: true });
    expect(onSubmit).toHaveBeenCalledTimes(1);
  });

  it("leaves every other composer as it was: Enter is a newline", () => {
    const { editor, onSubmit } = setup({ submitOnEnter: false });
    fireEvent.keyDown(editor, { key: "Enter" });
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

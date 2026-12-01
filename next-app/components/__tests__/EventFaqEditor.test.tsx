import { describe, expect, it } from "vitest";
import { useState } from "react";
import { fireEvent, render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { EventFaqEditor, faqBody, type FaqDraft } from "../EventFaqEditor";
import cardMessages from "@/lib/i18n/messages/groupSidebarCards";

/**
 * OSO-594, Niels' feedback: lists typed into a card under Om (and an event's
 * FAQ answer, the same editor) were saved as nothing. Each answer's editor
 * sits in the editor's own <li>, and the serializer took that for a list
 * nested in an item. What a save sends is `faqBody`; the server renders it
 * (backend/test/api-v1-groups.test.ts holds the read).
 */
describe("EventFaqEditor answers with lists", () => {
  function Harness({ cards }: { cards?: boolean }) {
    const [items, setItems] = useState<FaqDraft[]>([{ key: "k", question: "Links", answer: "", answerRaw: "" }]);
    return (
      <>
        <EventFaqEditor items={items} onChange={setItems} onSubmit={() => {}} {...(cards ? { messages: cardMessages } : {})} />
        <output data-testid="sent">{JSON.stringify(faqBody(items))}</output>
      </>
    );
  }
  const mount = (cards?: boolean) =>
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Harness cards={cards} />
      </QueryClientProvider>,
    );
  const sent = () => JSON.parse(screen.getByTestId("sent").textContent!);
  const editor = () => document.querySelector(".theta-rich-text-input") as HTMLElement;

  it("sends a list made with the row's button", () => {
    mount(true);
    editor().textContent = "Hjemmeside";
    fireEvent.input(editor());
    const range = document.createRange();
    range.setStart(editor().firstChild!, 3);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    fireEvent.click(screen.getByRole("button", { name: "Punktopstilling" }));
    expect(sent()).toEqual([{ question: "Links", answer: "- Hjemmeside" }]);
  });

  it("sends a bulleted and a numbered list in an event's FAQ answer", () => {
    mount();
    editor().innerHTML = "<ul><li>Kaffe</li><li>Kage</li></ul><ol><li>Mød op</li><li>Hils på</li></ol>";
    fireEvent.input(editor());
    expect(sent()).toEqual([{ question: "Links", answer: "- Kaffe\n- Kage\n\n1. Mød op\n2. Hils på" }]);
  });
});

/** OSO-1488: on the create form the FAQ is a link until it has an entry. */
describe("EventFaqEditor folded", () => {
  function Harness() {
    const [items, setItems] = useState<FaqDraft[]>([]);
    return <EventFaqEditor items={items} onChange={setItems} onSubmit={() => {}} folded />;
  }
  it("gives the focus back to the link when the last entry is removed", () => {
    render(
      <QueryClientProvider client={new QueryClient()}>
        <Harness />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /Spørgsmål og svar/ }));
    expect(screen.getByRole("textbox", { name: "Spørgsmål 1" })).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Fjern spørgsmål 1" }));
    expect(screen.getByRole("button", { name: /Spørgsmål og svar/ })).toHaveFocus();
  });
});


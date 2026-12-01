import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

/** A group's members, for a members-only post (none unless a test says so). */
const groupMembers = vi.hoisted(() => ({ items: undefined as { id: number; name: string; avatar: object; isBot: boolean }[] | undefined }));
vi.mock("@/lib/hooks/useRecipientSearch", () => ({
  useGroupRecipientsQuery: () => ({ data: groupMembers.items && { items: groupMembers.items }, isError: false }),
  useRecipientSearch: () => ({
    results: [{ id: 7, name: "Serge Holm", avatar: { small: null, medium: null, large: null } }],
    truncated: false,
  }),
}));
const mutate = vi.hoisted(() => vi.fn());
const ANNA = { id: 8, name: "Anna Berg", avatar: { small: "", medium: "", large: "" }, isBot: false };
const ME = { id: 1, name: "Mig Selv", avatar: { small: "", medium: "", large: "" } };
const BO = { id: 10, name: "Bo Lund", avatar: { small: "", medium: "", large: "" }, isBot: false };
vi.mock("@/lib/hooks/useConversations", () => ({
  useMe: () => ({ data: ME }),
  useSendInto: () => ({ mutate, isError: false, isPending: false }),
  useConversations: () => ({
    data: {
      pages: [
        {
          items: [
            { isGroup: false, isRequest: false, isSelfConversation: false, participants: [{ isSelf: true, user: ME }, { isSelf: false, user: ANNA }] },
            { isGroup: false, isRequest: false, isSelfConversation: true, participants: [{ isSelf: true, user: ME }] },
            { isGroup: false, isRequest: false, isSelfConversation: false, participants: [{ isSelf: true, user: ME }, { isSelf: false, user: BO }] },
            { isGroup: true, isRequest: false, isSelfConversation: false, participants: [{ isSelf: false, user: { id: 9, name: "Gruppe" } }] },
          ],
        },
      ],
    },
  }),
}));
/** What the lookups answer: with one person (by id), and with several. */
const lookup = vi.hoisted(() => ({
  one: {} as Record<number, { conversationId: number | null; leftConversationId: number | null; firstMessageIsRequest: boolean; canMessage?: boolean }>,
  several: { conversationId: null as number | null, leftConversationId: null as number | null },
  /** A lookup that failed once and is being tried again: no answer yet. */
  retrying: false,
}));
const NONE = { conversationId: null, leftConversationId: null, firstMessageIsRequest: false, canMessage: true };
vi.mock("@/lib/hooks/useUserMessaging", () => ({
  useUserMessaging: (id: number | null) =>
    id != null && lookup.retrying
      ? { data: undefined, isPending: true, failureCount: 1 }
      : { data: id == null ? undefined : { ...NONE, ...lookup.one[id] }, isPending: id == null, failureCount: 0 },
  useConversationsWith: (ids: number[]) => ({ data: ids.length > 1 ? lookup.several : undefined, isPending: ids.length < 2, isPlaceholderData: false, failureCount: 0 }),
}));
vi.mock("@/app/beskeder/NewConversation", () => ({
  RejoinCard: ({ conversationId }: { conversationId: number }) => <button type="button">Deltag igen i samtale {conversationId}</button>,
}));

beforeEach(() => {
  localStorage.clear();
  mutate.mockClear();
  lookup.one = {};
  lookup.several = { conversationId: null, leftConversationId: null };
  lookup.retrying = false;
  groupMembers.items = undefined;
});

import { SendPostDialog, SendPostForm } from "../SendPostDialog";
import { moveDraft } from "@/lib/hooks/useDraft";

/**
 * NOTHING BETWEEN THE SUGGESTIONS AND THE PAGE CLIPS (OSO-971). `DialogBody`
 * scrolls by default, and a scrolling box clips what hangs past its edge — so
 * the list, drawn over the footer, showed only its top few pixels.
 */
describe("SendPostDialog", () => {
  it("scrolls its body until a name is typed, so Send stays reachable when zoomed", () => {
    render(<SendPostDialog link="https://theta.dk/p/1" onClose={() => {}} onSent={() => {}} />);
    const body = screen.getByLabelText("Til").closest(".space-y-2")!;
    expect(body.className).toContain("overflow-y-auto");
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Serge" } });
    expect(body.className).not.toContain("overflow-y-auto");
  });

  it("names both fields with a label you can see, not a placeholder", () => {
    render(<SendPostDialog link="https://theta.dk/p/1" onClose={() => {}} onSent={() => {}} />);

    expect(screen.getByLabelText("Til")).toBe(screen.getByRole("combobox"));
    expect(screen.getByLabelText("Besked")).toBe(screen.getByRole("textbox", { name: "Besked" }));
  });

  it("hangs the picker's suggestions out of a body that does not scroll", () => {
    render(<SendPostDialog link="https://theta.dk/p/1" onClose={() => {}} onSent={() => {}} />);

    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Serge" } });

    const list = screen.getByRole("listbox");
    expect(screen.getByRole("option", { name: /Serge Holm/ })).toBeInTheDocument();
    // The floating list scrolls inside itself; above it, nothing may.
    const floating = list.closest(".absolute");
    expect(floating).not.toBeNull();
    expect(floating?.parentElement?.closest(".overflow-y-auto")).toBeNull();
  });

  /**
   * OSO-1311: the message is the link, to be written around or edited, and
   * what is in the field is what is sent.
   */
  const sendTo = (message?: string) => {
    mutate.mockClear();
    render(<SendPostDialog link="https://theta.dk/p/1" onClose={() => {}} onSent={() => {}} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Serge" } });
    fireEvent.click(screen.getByRole("option", { name: /Serge Holm/ }));
    const field = screen.getByRole("textbox", { name: "Besked" });
    expect(field).toHaveValue("https://theta.dk/p/1 ");
    if (message !== undefined) fireEvent.change(field, { target: { value: message } });
    fireEvent.click(screen.getByRole("button", { name: "Send til Serge" }));
    return mutate.mock.calls[0]?.[0];
  };

  it("sends the link as it stands", () => {
    expect(sendTo()).toMatchObject({ bodyMarkdown: "https://theta.dk/p/1" });
  });

  it("sends the message as written around the link", () => {
    expect(sendTo("Se lige det her https://theta.dk/p/1  ")).toMatchObject({ bodyMarkdown: "Se lige det her https://theta.dk/p/1" });
  });

  it("sends the bare link when the message was emptied", () => {
    expect(sendTo("   ")).toMatchObject({ bodyMarkdown: "https://theta.dk/p/1" });
  });

  it("offers the people last written to before anything is typed, and picks one with a click", () => {
    mutate.mockClear();
    render(<SendPostDialog link="https://theta.dk/p/1" onClose={() => {}} onSent={() => {}} />);
    expect(screen.getByRole("heading", { name: "Seneste" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Gruppe/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    expect(screen.queryByRole("heading", { name: "Seneste" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Send til Anna" }));
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ recipientUserIds: [8], conversationId: null });
  });

  it("hides its own list while the picker's matches are up", () => {
    render(<SendPostDialog link="https://theta.dk/p/1" onClose={() => {}} onSent={() => {}} />);
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Serge" } });
    expect(screen.queryByRole("heading", { name: "Seneste" })).toBeNull();
    expect(screen.getByRole("option", { name: /Serge Holm/ })).toBeInTheDocument();
  });

  it("is titled after what it sends", () => {
    render(<SendPostDialog link="https://theta.dk/grupper/x" kind="group" onClose={() => {}} onSent={() => {}} />);
    expect(screen.getByRole("dialog", { name: "Send gruppe som besked" })).toBeInTheDocument();
  });
});

/**
 * ON A PHONE, NATIVE'S PAGE (`app/beskeder/send`): the same form, laid out
 * and behaving as Native's "Send opslag som besked".
 */
describe("SendPostForm on a phone's page", () => {
  it("leaves the keyboard down as it opens, and keeps the message and Send at the foot", () => {
    render(<SendPostForm page link="https://theta.dk/p/1" onSent={() => {}} />);

    expect(document.activeElement).not.toBe(screen.getByRole("combobox"));
    const foot = screen.getByRole("textbox", { name: "Besked" }).closest(".sticky")!;
    expect(foot).toContainElement(screen.getByRole("button", { name: "Send" }));
  });

  it("does not take focus to the message on a pick, and says who it went to", () => {
    const onSent = vi.fn();
    render(<SendPostForm page link="https://theta.dk/p/1" onSent={onSent} />);

    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    expect(document.activeElement).not.toBe(screen.getByRole("textbox", { name: "Besked" }));
    fireEvent.click(screen.getByRole("button", { name: "Send til Anna" }));
    mutate.mock.calls[0][1].onSuccess();
    expect(onSent).toHaveBeenCalledWith("Sendt til Anna Berg");
  });

  it("sends to several people as one new conversation, as Native's", () => {
    const onSent = vi.fn();
    render(<SendPostForm page link="https://theta.dk/p/1" onSent={onSent} />);

    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Serge" } });
    fireEvent.click(screen.getByRole("option", { name: /Serge Holm/ }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));

    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ recipientUserIds: [8, 7], conversationId: null });
    mutate.mock.calls[0][1].onSuccess();
    expect(onSent).toHaveBeenCalledWith("Sendt til 2 personer");
  });

});

/** OSO-1311: the rest of Native's "Send opslag som besked", on a computer and a phone alike. */
describe("SendPostForm, as Native's", () => {
  const pickBoth = () => {
    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    fireEvent.change(screen.getByRole("combobox"), { target: { value: "Serge" } });
    fireEvent.click(screen.getByRole("option", { name: /Serge Holm/ }));
  };

  it("lets the computer's dialog pick several people too", () => {
    render(<SendPostDialog link="https://theta.dk/p/1" onClose={() => {}} onSent={() => {}} />);
    pickBoth();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ recipientUserIds: [8, 7] });
  });

  it("sends into the conversation already there with exactly those people", () => {
    lookup.several = { conversationId: 55, leftConversationId: null };
    render(<SendPostForm link="https://theta.dk/p/1" onSent={() => {}} />);
    pickBoth();
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ conversationId: 55 });
  });

  it("offers Deltag igen for a conversation you left, in place of the message and Send", () => {
    lookup.one[8] = { conversationId: null, leftConversationId: 66, firstMessageIsRequest: false };
    render(<SendPostDialog link="https://theta.dk/p/1" onClose={() => {}} onSent={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    expect(screen.getByRole("button", { name: "Deltag igen i samtale 66" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Send til Anna" })).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Besked" })).toBeNull();
  });

  it("brings the list back with + to add more, as Native's", () => {
    render(<SendPostForm page link="https://theta.dk/p/1" onSent={() => {}} />);
    expect(screen.queryByRole("button", { name: "Tilføj deltagere" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    expect(screen.queryByRole("heading", { name: "Seneste" })).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Tilføj deltagere" }));
    expect(screen.getByRole("heading", { name: "Seneste" })).toBeInTheDocument();
    // Neither Anna, already picked, nor you beside her.
    expect(screen.queryByRole("button", { name: /^Anna Berg$/ })).toBeNull();
    expect(screen.queryByRole("button", { name: /Mig Selv/ })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /Bo Lund/ }));
    fireEvent.click(screen.getByRole("button", { name: "Send" }));
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ recipientUserIds: [8, 10] });
  });

  it("keeps what was written when it is left, and starts from the link otherwise", () => {
    const first = render(<SendPostForm link="https://theta.dk/p/1" onSent={() => {}} />);
    const field = screen.getByRole("textbox", { name: "Besked" });
    expect(field).toHaveValue("https://theta.dk/p/1 ");
    fireEvent.change(field, { target: { value: "Se her https://theta.dk/p/1" } });
    first.unmount();

    render(<SendPostForm link="https://theta.dk/p/1" onSent={() => {}} />);
    expect(screen.getByRole("textbox", { name: "Besked" })).toHaveValue("Se her https://theta.dk/p/1");
  });

  it("takes the text along to whoever is picked, and forgets it once sent", () => {
    render(<SendPostForm link="https://theta.dk/p/1" onSent={() => {}} />);
    fireEvent.change(screen.getByRole("textbox", { name: "Besked" }), { target: { value: "Til dig" } });
    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    expect(screen.getByRole("textbox", { name: "Besked" })).toHaveValue("Til dig");
    fireEvent.click(screen.getByRole("button", { name: "Send til Anna" }));
    mutate.mock.calls[0][1].onSuccess();
    expect(localStorage.getItem("theta:draft:message:new:del:https://theta.dk/p/1:8")).toBeNull();
  });

  it("offers yourself, for a note, and says it went to you", () => {
    const onSent = vi.fn();
    lookup.one[1] = { conversationId: 77, leftConversationId: null, firstMessageIsRequest: false };
    render(<SendPostForm link="https://theta.dk/p/1" onSent={onSent} />);
    fireEvent.click(screen.getByRole("button", { name: /Mig Selv/ }));
    fireEvent.click(screen.getByRole("button", { name: "Send til dig selv" }));
    expect(mutate.mock.calls[0]?.[0]).toMatchObject({ conversationId: 77, recipientUserIds: [1] });
    mutate.mock.calls[0][1].onSuccess();
    expect(onSent).toHaveBeenCalledWith("Sendt til dig selv");
  });

  it("does not offer a group's AI bots among its members", () => {
    groupMembers.items = [ANNA, { id: 20, name: "Haven-bot", avatar: {}, isBot: true }];
    render(<SendPostForm link="https://theta.dk/p/1" members={{ slug: "haven", name: "Haven" }} onSent={() => {}} />);
    expect(screen.getByRole("button", { name: /Anna Berg/ })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Haven-bot/ })).toBeNull();
  });

  it("waits to send while a failed lookup is tried again", () => {
    render(<SendPostForm link="https://theta.dk/p/1" onSent={() => {}} />);
    lookup.retrying = true;
    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    expect(screen.getByRole("button", { name: /Send til Anna/ })).toBeDisabled();
  });

  it("says nothing of a request to somebody you may not write to", () => {
    lookup.one[8] = { conversationId: null, leftConversationId: null, firstMessageIsRequest: true, canMessage: false };
    render(<SendPostForm link="https://theta.dk/p/1" onSent={() => {}} />);
    fireEvent.click(screen.getByRole("button", { name: /Anna Berg/ }));
    expect(screen.queryByText(/anmodning/i)).toBeNull();
  });

  it("does not offer yourself among a members-only post's group", () => {
    render(<SendPostForm link="https://theta.dk/p/1" members={{ slug: "haven", name: "Haven" }} onSent={() => {}} />);
    expect(screen.queryByRole("button", { name: /Mig Selv/ })).toBeNull();
  });
});

/** Into a conversation you go back to: added to a draft it already has, as Native's. */
describe("moveDraft with append", () => {
  it("adds the text after a draft already there, once", () => {
    localStorage.setItem("theta:draft:a", "Se her https://theta.dk/p/1");
    localStorage.setItem("theta:draft:message:66", "Halvskrevet");
    moveDraft("a", "message:66", { append: true });
    expect(localStorage.getItem("theta:draft:message:66")).toBe("Halvskrevet\n\nSe her https://theta.dk/p/1");
    expect(localStorage.getItem("theta:draft:a")).toBeNull();

    localStorage.setItem("theta:draft:a", "Se her https://theta.dk/p/1");
    moveDraft("a", "message:66", { append: true });
    expect(localStorage.getItem("theta:draft:message:66")).toBe("Halvskrevet\n\nSe her https://theta.dk/p/1");
  });

  it("still leaves a draft alone without it", () => {
    localStorage.setItem("theta:draft:a", "Ny");
    localStorage.setItem("theta:draft:b", "Gammel");
    moveDraft("a", "b");
    expect(localStorage.getItem("theta:draft:b")).toBe("Gammel");
    expect(localStorage.getItem("theta:draft:a")).toBe("Ny");
  });
});

import { describe, it, expect, vi, beforeEach } from "vitest";
import { render } from "@testing-library/react";
import type { Conversation, UserSummary } from "@/lib/api/messages";
import { LocaleProvider } from "@/lib/i18n/client";

/**
 * A conversation's browser tab names the people in it, as the inbox row does
 * (OSO-1339), rather than "Samtale" for every one of them.
 */

const stub: { conversation: Conversation | undefined } = { conversation: undefined };
vi.mock("@/lib/hooks/useConversation", () => ({
  useConversation: () => ({ data: stub.conversation }),
}));
vi.mock("next/navigation", () => ({ useParams: () => ({ id: "1" }) }));
const titles: (string | null | undefined)[] = [];
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: (t?: string | null) => titles.push(t) }));

import ConversationPage from "../(samtaler)/[id]/page";

const user = (id: number, name: string): UserSummary =>
  ({ id, name, avatar: { small: "", medium: "", large: "" }, isBot: false }) as UserSummary;

const dm = {
  id: 1,
  name: null,
  participants: [
    { user: user(7, "Esther Lindholm"), isSelf: false },
    { user: user(9, "Niels Melballe"), isSelf: true },
  ],
  formerParticipants: [],
} as unknown as Conversation;

beforeEach(() => {
  titles.length = 0;
  stub.conversation = undefined;
});

describe("a conversation's tab title", () => {
  it("names the other person once the conversation is known", () => {
    stub.conversation = dm;
    render(<ConversationPage />);
    expect(titles.at(-1)).toBe("Beskeder — Esther Lindholm");
  });

  it("says Samtale while the conversation is on its way", () => {
    render(<ConversationPage />);
    expect(titles.at(-1)).toBe("Samtale");
  });

  it("says it in English", () => {
    stub.conversation = dm;
    render(
      <LocaleProvider locale="en" enabled>
        <ConversationPage />
      </LocaleProvider>,
    );
    expect(titles.at(-1)).toBe("Messages — Esther Lindholm");
  });
});

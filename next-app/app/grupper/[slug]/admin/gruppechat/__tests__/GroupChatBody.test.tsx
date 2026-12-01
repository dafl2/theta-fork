import { beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render as rtlRender } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";

const group = vi.hoisted(() => ({ value: null as unknown }));
const mutate = vi.hoisted(() => vi.fn());
const chat = vi.hoisted(() => ({ value: undefined as unknown }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({ data: group.value, isLoading: false }) }));
vi.mock("@/lib/hooks/useGroups", () => ({
  useUpdateGroup: () => ({ mutate }),
  groupUpdateKey: (ref: string) => ["v1", "group-update", ref],
}));
vi.mock("@/lib/hooks/useGroupChat", () => ({
  useGroupChat: () => ({ data: chat.value, isLoading: false }),
  useCreateGroupChat: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
}));
vi.mock("@/components/GroupAdminFrame", () => ({ AdminCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

import { GroupChatBody } from "../GroupChatBody";

const base = {
  slug: "haven",
  name: "Haven",
  can: { administer: true },
  sharePostsInChat: false,
  shareEventsInChat: false,
};

beforeEach(() => {
  mutate.mockClear();
  chat.value = undefined;
});

/** The page reads the saves still out from the mutation cache; these tests send none. */
const render = (ui: ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

const POSTS = "Del alle nye opslag i gruppechatten";
const EVENTS = "Del alle nye begivenheder i gruppechatten";

describe("a group's Gruppechat admin page (OSO-1634)", () => {
  it("has the posts and the events switch, each on its own, once the group has its chat", () => {
    group.value = { ...base, sharePostsInChat: true };
    chat.value = { conversationId: 31, can: { create: false } };
    const { getByRole } = render(<GroupChatBody slug="haven" />);
    const posts = getByRole("switch", { name: POSTS });
    const events = getByRole("switch", { name: EVENTS });
    expect(posts).toBeChecked();
    expect(events).not.toBeChecked();
    fireEvent.click(posts);
    expect(mutate).toHaveBeenLastCalledWith({ sharePostsInChat: false });
    fireEvent.click(events);
    expect(mutate).toHaveBeenLastCalledWith({ shareEventsInChat: true });
  });

  it("says a single post can always be shared from its menu", () => {
    group.value = base;
    chat.value = { conversationId: 31, can: { create: false } };
    const { getByText } = render(<GroupChatBody slug="haven" />);
    expect(getByText(/"Del i gruppechatten" i opslagets menu/)).toBeTruthy();
  });

  it("has only the chat's own switch while the group has no chat", () => {
    group.value = base;
    chat.value = { conversationId: null, can: { create: true } };
    const { getByRole, queryByRole } = render(<GroupChatBody slug="haven" />);
    expect(getByRole("switch", { name: "Gruppechat" })).not.toBeChecked();
    expect(queryByRole("switch", { name: POSTS })).toBeNull();
    expect(queryByRole("switch", { name: EVENTS })).toBeNull();
  });

  it("tells an admin without a seat why they cannot turn it on", () => {
    group.value = base;
    chat.value = { conversationId: null, can: { create: false } };
    const { getByRole, getByText } = render(<GroupChatBody slug="haven" />);
    expect(getByRole("switch", { name: "Gruppechat" })).toBeDisabled();
    expect(getByText(/selv er medlem af gruppen/)).toBeTruthy();
  });
});

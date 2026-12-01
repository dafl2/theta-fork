import { beforeEach, describe, it, expect, vi } from "vitest";
import { fireEvent, render as rtlRender, within } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactElement } from "react";

const group = vi.hoisted(() => ({ value: null as unknown }));
const mutate = vi.hoisted(() => vi.fn());
vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({ data: group.value, isLoading: false }) }));
vi.mock("@/lib/hooks/useGroups", () => ({
  useUpdateGroup: () => ({ mutate }),
  groupUpdateKey: (ref: string) => ["v1", "group-update", ref],
}));
vi.mock("@/components/GroupAdminFrame", () => ({ AdminCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));

import { TabsBody } from "../TabsBody";

const base = {
  slug: "haven",
  name: "Haven",
  depth: 1,
  subGroupCount: 0,
  can: { administer: true, createSubGroup: true },
  hiddenTabs: [],
  customEmojisEnabled: true,
  customEmojisWhoCanAdd: "admins_only",
};

beforeEach(() => {
  mutate.mockClear();
});

/** The page reads the saves still out from the mutation cache; these tests send none. */
const render = (ui: ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient()}>{ui}</QueryClientProvider>);

describe("a group's Faner admin page", () => {
  it("has no Undergrupper switch at the bottom level, where a group has no subgroups (depth 3)", () => {
    group.value = { ...base, depth: 3, can: { administer: true, createSubGroup: false } };
    const { queryByText, getByText } = render(<TabsBody slug="haven" />);
    expect(getByText("Dokumenter")).toBeTruthy();
    expect(queryByText("Undergrupper")).toBeNull();
  });

  it("keeps the Undergrupper switch for a top-level group", () => {
    group.value = base;
    const { getByText } = render(<TabsBody slug="haven" />);
    expect(getByText("Undergrupper")).toBeTruthy();
  });

  it("gives a sub-group at depth 2 its Undergrupper switch (OSO-1375)", () => {
    group.value = { ...base, depth: 2 };
    const { getByText } = render(<TabsBody slug="haven" />);
    expect(getByText("Undergrupper")).toBeTruthy();
  });

  it("turns the group's Emojis on and off with the other tabs", () => {
    group.value = { ...base, customEmojisEnabled: false };
    const { getByText } = render(<TabsBody slug="haven" />);
    const row = getByText("Emojis").closest("div")!.parentElement!;
    const toggle = within(row).getByRole("switch");
    expect(toggle).not.toBeChecked();
    fireEvent.click(toggle);
    expect(mutate).toHaveBeenCalledWith({ customEmojisEnabled: true });
  });

  it("asks who may add emojis under the Emojis switch, as one choice (OSO-1420)", () => {
    group.value = base;
    const { getByRole } = render(<TabsBody slug="haven" />);
    expect(getByRole("radiogroup", { name: "Hvem kan tilføje emojis?" })).toBeTruthy();
    expect(getByRole("radio", { name: "Kun admins" })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(getByRole("radio", { name: "Alle medlemmer" }));
    expect(mutate).toHaveBeenCalledWith({ customEmojisWhoCanAdd: "members" });
  });

  it("does not ask who may add emojis while the group has none", () => {
    group.value = { ...base, customEmojisEnabled: false };
    const { queryByRole } = render(<TabsBody slug="haven" />);
    expect(queryByRole("radiogroup")).toBeNull();
  });

  it("has no group chat rows: the chat has its own page (OSO-1634)", () => {
    group.value = base;
    const { queryByText } = render(<TabsBody slug="haven" />);
    expect(queryByText("Gruppechat")).toBeNull();
  });
});

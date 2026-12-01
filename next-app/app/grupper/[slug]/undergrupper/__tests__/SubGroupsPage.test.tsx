import { describe, it, expect, vi } from "vitest";
import { act, render, screen } from "@testing-library/react";
import { Suspense, type ReactNode } from "react";

/** The sub-groups each parent lists, by the `parent` the page asks for. */
const lists = vi.hoisted(() => ({ value: {} as Record<string, unknown[]> }));
const groupDoc = vi.hoisted(() => ({ value: null as unknown }));

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({ data: groupDoc.value }) }));
vi.mock("@/lib/hooks/useGroups", () => ({
  useV1Groups: ({ parent }: { parent: string }) => ({
    data: { pages: [{ items: lists.value[parent] ?? [] }] },
    isLoading: false,
    hasNextPage: false,
  }),
  flatGroups: (d: { pages: { items: unknown[] }[] } | undefined) => d?.pages.flatMap((p) => p.items) ?? [],
}));
vi.mock("@/components/ui/Loading", () => ({
  Loader: () => null,
  useLoadGate: () => ({ show: true, fade: false }),
  LoadGate: ({ children }: { children: ReactNode | (() => ReactNode) }) => <>{typeof children === "function" ? children() : children}</>,
}));

vi.mock("@/components/SubGroups", () => ({
  CreateSubGroupForm: ({ parentId, parentName }: { parentId: string; parentName: string }) => (
    <div data-testid="create-form">{`${parentId}:${parentName}`}</div>
  ),
}));

import SubGroupsPage from "../page";

const sub = (id: number, name: string, subGroupCount = 0) => ({
  id,
  slug: String(id),
  name,
  memberCount: 2,
  subGroupCount,
  audience: "open",
  descriptionHtml: null,
  coverImageUrl: null,
});

async function renderPage(group: Record<string, unknown>) {
  groupDoc.value = { id: 1, slug: "1", name: "Haven", subGroupCount: 2, can: { createSubGroup: false }, ...group };
  await act(async () => {
    render(
      <Suspense fallback={null}>
        <SubGroupsPage params={Promise.resolve({ slug: "1" })} />
      </Suspense>,
    );
  });
}

describe("the Undergrupper tab", () => {
  it("shows a sub-group's own sub-groups under its card, and asks only for those that have some (OSO-1509)", async () => {
    lists.value = { "1": [sub(2, "Bede", 1), sub(3, "Drivhus")], "2": [sub(4, "Tomater")], "3": [sub(5, "Aldrig spurgt")] };
    await renderPage({});
    const nested = screen.getByRole("link", { name: /Tomater/ });
    expect(nested.getAttribute("href")).toBe("/grupper/4");
    expect(nested.closest("ul")).toBeTruthy();
    expect(screen.queryByText("Aldrig spurgt")).toBeNull();
  });
});

describe("creating a sub-group from the tab (OSO-1506)", () => {
  it("offers Opret undergruppe to whoever may create one, and opens the form in place", async () => {
    lists.value = { "1": [sub(2, "Bede")] };
    await renderPage({ can: { createSubGroup: true } });
    await act(async () => screen.getByRole("button", { name: "+ Opret undergruppe" }).click());
    expect(screen.getByTestId("create-form").textContent).toBe("1:Haven");
  });

  it("offers nothing to a member", async () => {
    lists.value = { "1": [sub(2, "Bede")] };
    await renderPage({});
    expect(screen.queryByRole("button", { name: "+ Opret undergruppe" })).toBeNull();
  });

  it("tells an admin of an empty tab what the button is for", async () => {
    lists.value = { "1": [] };
    await renderPage({ subGroupCount: 0, can: { createSubGroup: true } });
    expect(screen.getByText("Ingen undergrupper endnu. Opret en for at organisere gruppen.")).toBeTruthy();
  });
});

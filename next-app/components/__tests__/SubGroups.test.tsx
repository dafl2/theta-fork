import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Group } from "@theta/api-client";

const children = vi.hoisted(() => ({ value: [] as unknown[] }));
vi.mock("@/lib/hooks/useGroups", () => ({
  useCreateGroup: () => ({ mutate: vi.fn(), isPending: false, isError: false }),
  useV1Groups: () => ({ data: { pages: [{ items: children.value }] }, isLoading: false, hasNextPage: false }),
  flatGroups: (d: { pages: { items: unknown[] }[] } | undefined) => d?.pages.flatMap((p) => p.items) ?? [],
}));

import { SubGroups } from "../SubGroups";

const parent = (over: Partial<Group> = {}) =>
  ({ id: 1, slug: "horne", name: "Horne Land", depth: 1, subGroupCount: 1, can: { administer: true, createSubGroup: true }, ...over }) as Group;
const child = (over: Record<string, unknown> = {}) =>
  ({ id: 2, slug: "udvalg", name: "Udvalg", memberCount: 3, coverImageUrl: null, audience: "members_only", ...over }) as Group;

describe("a group's sub-groups (admin list)", () => {
  it("marks a members-only sub-group with its parent's name, and not an open one", () => {
    children.value = [child(), child({ id: 3, slug: "kob", name: "Køb, salg, bytte", audience: "open" })];
    render(<SubGroups group={parent()} />);
    expect(screen.getAllByText("Kun for medlemmer af Horne Land")).toHaveLength(1);
    expect(screen.getByText("Udvalg").closest("a")!.textContent).toContain("Kun for medlemmer af Horne Land");
  });

  it("lets a depth-2 admin create one: the server says it may (D2)", () => {
    children.value = [];
    render(<SubGroups group={parent({ depth: 2, subGroupCount: 0 })} />);
    expect(screen.getByRole("button", { name: "+ Opret undergruppe" })).toBeInTheDocument();
  });

  it("opens the form with the caret in Navn, and gives it back to Opret on Annullér", () => {
    children.value = [];
    render(<SubGroups group={parent({ subGroupCount: 0 })} />);
    fireEvent.click(screen.getByRole("button", { name: "+ Opret undergruppe" }));
    expect(screen.getByLabelText("Navn")).toHaveFocus();
    fireEvent.click(screen.getByRole("button", { name: "Annullér" }));
    expect(screen.getByRole("button", { name: "+ Opret undergruppe" })).toHaveFocus();
  });

  it("has no card or heading of its own: the admin page's card and title are the frame (Niels 2026-11-09)", () => {
    children.value = [child()];
    const { container } = render(<SubGroups group={parent()} />);
    expect(screen.queryByRole("heading")).not.toBeInTheDocument();
    expect(container.querySelector(".rounded-card, .border")).toBeNull();
    // The form opens in the same card, under a thin line, not in a box.
    fireEvent.click(screen.getByRole("button", { name: "+ Opret undergruppe" }));
    const form = screen.getByLabelText("Navn").closest(".space-y-3")!;
    expect(form.className).not.toMatch(/\brounded/);
    expect(form.className).toMatch(/\bborder-t\b/);
  });

  it("offers no create where the server says no (the bottom level), and shows nothing when empty", () => {
    children.value = [];
    const { container } = render(
      <SubGroups group={parent({ depth: 3, subGroupCount: 0, can: { administer: true, createSubGroup: false } as Group["can"] })} />,
    );
    expect(container.textContent).toBe("");
  });
});

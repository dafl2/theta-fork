import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";

/**
 * The Undergrupper page is flat (Niels 2026-11-09, "so many boxes inside
 * boxes"): the page's title, then ONE card with the list and "+ Opret
 * undergruppe", and the form opens in that card without a box of its own.
 * The real frame and list here, only the data mocked.
 */

const group = { id: 1, slug: "haven", name: "Haven", depth: 1, subGroupCount: 1, can: { administer: true, createSubGroup: true } };
const child = { id: 2, slug: "udvalg", name: "Udvalg", memberCount: 3, coverImageUrl: null, audience: "members_only" };

vi.mock("next/navigation", () => ({ useRouter: () => ({ replace: vi.fn() }) }));
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({ data: group, isLoading: false }) }));
vi.mock("@/lib/hooks/useGroups", () => ({
  useCreateGroup: () => ({ mutateAsync: vi.fn(), isPending: false, isError: false }),
  useV1Groups: () => ({ data: { pages: [{ items: [child] }] }, isLoading: false, hasNextPage: false }),
  flatGroups: (d: { pages: { items: unknown[] }[] } | undefined) => d?.pages.flatMap((p) => p.items) ?? [],
}));

import { SubGroupsBody } from "../SubGroupsBody";

describe("the Undergrupper page's structure", () => {
  it("has one heading, one card, and the form inline in it", () => {
    const { container } = render(<SubGroupsBody slug="haven" />);
    expect(screen.getAllByRole("heading").map((h) => h.textContent)).toEqual(["Undergrupper"]);
    expect(container.querySelectorAll(".rounded-card")).toHaveLength(1);

    fireEvent.click(screen.getByRole("button", { name: "+ Opret undergruppe" }));
    // Still one card: the form's only frame is a line above it.
    expect(container.querySelectorAll(".rounded-card")).toHaveLength(1);
    const boxes = [...container.querySelectorAll("div, a, fieldset, label")].filter(
      (el) => el.classList.contains("border") && !el.classList.contains("rounded-card"),
    );
    expect(boxes).toEqual([]);
    expect(screen.getByRole("group", { name: "Hvem kan finde og blive medlem?" })).toBeInTheDocument();
  });
});

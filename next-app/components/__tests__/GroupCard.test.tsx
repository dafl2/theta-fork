import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Group } from "@theta/api-client";

import { GroupCard } from "../GroupCard";

const group = (overrides: Partial<Group> = {}) =>
  ({
    id: 7,
    slug: "7",
    name: "Bestyrelsen",
    coverImageUrl: null,
    descriptionHtml: null,
    memberCount: 5,
    privacyLevel: "public_group",
    viewerMembership: null,
    parentGroup: null,
    ancestors: [],
    depth: 1,
    audience: null,
    ...overrides,
  }) as Group;

/**
 * OSO-1377: in Udforsk grupper a board's group read as a group of its own. A
 * sub-group's card names the group it sits under.
 */
describe("GroupCard: the parent group", () => {
  it("shows the parent's bare name as a chip, and says it after the group's own name", () => {
    render(
      <GroupCard
        group={group({
          depth: 2,
          parentGroup: { id: 3, slug: "3", name: "Albumklubben" } as Group["parentGroup"],
          ancestors: [{ id: 3, slug: "3", name: "Albumklubben", depth: 1 }] as Group["ancestors"],
        })}
      />,
    );
    // Seen: the parent's name alone, hidden from a screen reader.
    const chip = screen.getByText("Albumklubben");
    expect(chip.closest("[aria-hidden='true']")).not.toBeNull();
    // Heard: the group first, then whose it is, once.
    const name = screen.getByRole("link").textContent ?? "";
    expect(name.indexOf("Bestyrelsen")).toBeLessThan(name.indexOf("Undergruppe af Albumklubben"));
    expect(name.match(/Undergruppe af/g)).toHaveLength(1);
  });

  it("shows the whole path at depth 3, root first, the root truncating first (D12)", () => {
    render(
      <GroupCard
        group={group({
          depth: 3,
          ancestors: [
            { id: 3, slug: "3", name: "Horne Land", depth: 1 },
            { id: 4, slug: "4", name: "Udvalg", depth: 2 },
          ] as Group["ancestors"],
        })}
      />,
    );
    const root = screen.getByText("Horne Land");
    const middle = screen.getByText("Udvalg");
    expect(root.closest("[aria-hidden='true']")?.textContent).toBe("Horne Land › Udvalg");
    // The root's level gives way; the nearest keeps its whole name until the
    // root is gone (a shrink factor of its own cost it a sub-pixel and an ellipsis).
    expect(root.parentElement!.className).toContain("shrink-[10]");
    expect(middle.parentElement!.className).toContain("shrink-0");
    expect(middle.parentElement!.className).toContain("max-w-full");
    expect(root.className).toContain("truncate");
    // Heard after the name, with commas, not the "›".
    expect(screen.getByRole("link").textContent).toContain("Undergruppe af Horne Land, Udvalg");
  });

  it("leaves out an ancestor the viewer may not see: only what the server sent", () => {
    render(
      <GroupCard
        group={group({ depth: 3, ancestors: [{ id: 3, slug: "3", name: "Horne Land", depth: 1 }] as Group["ancestors"] })}
      />,
    );
    expect(screen.getByText("Horne Land").closest("[aria-hidden='true']")?.textContent).toBe("Horne Land");
  });

  it("draws no chip for a sub-group none of whose ancestors the viewer may see", () => {
    render(<GroupCard group={group({ depth: 2, ancestors: [] })} />);
    expect(screen.queryByText(/Undergruppe af/)).toBeNull();
  });

  it("says nothing of the kind on a top-level group", () => {
    render(<GroupCard group={group()} />);
    expect(screen.queryByText(/Undergruppe af/)).toBeNull();
  });
});

import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Group } from "@theta/api-client";

/** OSO-1524: a home-feed card from a group the viewer follows says "Følger" on its group tab. */

vi.mock("next/navigation", () => ({
  usePathname: () => "/feed",
  useRouter: () => ({ push: vi.fn(), back: vi.fn(), replace: vi.fn() }),
}));
const followed = vi.hoisted(() => ({ value: null as Group | null }));
vi.mock("@/lib/hooks/useFollowGroup", () => ({ useFollowedGroup: () => followed.value }));

import { GroupTab } from "../GroupTab";

const group = { id: 5, slug: "5", name: "Boykot USA" };

describe("GroupTab", () => {
  it("marks a followed group's card with Følger, and says so to a screen reader", () => {
    followed.value = { id: 5, name: "Boykot USA", coverSquareUrl2x: null, coverImageUrl: null } as unknown as Group;
    render(<GroupTab group={group} />);
    expect(screen.getByRole("link", { name: "Boykot USA, følger" })).toHaveTextContent("Følger");
  });

  it("has no mark on a group of the viewer's own", () => {
    followed.value = null;
    render(<GroupTab group={group} />);
    const link = screen.getByRole("link", { name: "Boykot USA" });
    expect(link).not.toHaveTextContent("Følger");
  });
});

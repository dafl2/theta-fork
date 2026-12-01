import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Group } from "@theta/api-client";
import { MemberGrid } from "../MemberGrid";

/**
 * YOUR OWN ROW IN THE MEMBER LIST: first, and only once. Its role is a label
 * like everybody else's: the way out of the group is the membership button on
 * the group card (`GroupHeader`).
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));
vi.mock("next/navigation", () => ({ usePathname: () => "/grupper/aaben/medlemmer" }));
vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => true }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({
  useCurrentUser: () => ({ data: { id: 7, name: "Ida" } }),
}));

const person = (id: number, name: string, role = "member") => ({
  user: { id, name, avatar: { small: "", medium: "", large: "" }, isBot: false },
  role,
  isInherited: false,
  inheritedFrom: null,
});
const page = (rows: unknown[]) => ({
  data: rows,
  error: null,
  isLoading: false,
  hasNextPage: false,
  isFetchingNextPage: false,
  fetchNextPage: vi.fn(),
});
const leaveMutateAsync = vi.fn();
let bot: unknown[] = [];
vi.mock("@/lib/hooks/useMembers", () => ({
  // The list's own page has Ida LAST; the search by her name finds her. The
  // bot's spot asks for `bots: "only"`.
  useV1Members: (_ref: string, filters: { q?: string; bots?: string }) =>
    filters.bots === "only"
      ? page(bot)
      : filters.q === "Ida"
        ? page([person(7, "Ida")])
        : page([person(1, "Bo", "admin"), person(2, "Cy"), person(7, "Ida")]),
  flatMembers: (rows: unknown[]) => rows ?? [],
  useLeaveGroup: () => ({ mutateAsync: leaveMutateAsync, isPending: false }),
}));

const group = (leave = true) =>
  ({
    slug: "aaben",
    name: "Åben Gruppe",
    viewerMembership: { status: "active", role: "member" },
    can: { leave, withdraw: false },
  }) as unknown as Group;

const names = () =>
  screen.getAllByRole("link").map((a) => a.textContent ?? "").filter((t) => t.length > 1);

// A block, not `() => leaveMutateAsync.mockReset()`: what a beforeEach returns
// is run as its cleanup, and that would call the mock once more after the test.
beforeEach(() => {
  leaveMutateAsync.mockReset();
  bot = [];
});


describe("your own row in the member list", () => {
  it("comes first, and only once", () => {
    render(<MemberGrid groupRef="aaben" memberCount={3} group={group()} />);
    expect(names()).toEqual(["Ida", "Bo", "Cy"]);
  });

  it("puts the group's bot in a spot of its own, above the members", () => {
    bot = [{ ...person(9, "Hjælperen"), user: { ...person(9, "Hjælperen").user, isBot: true } }];
    render(<MemberGrid groupRef="aaben" memberCount={3} group={group()} />);
    const spot = screen.getByRole("region", { name: "Gruppens AI-bot" });
    expect(spot.textContent).toContain("Hjælperen");
    expect(names()).toEqual(["Hjælperen", "Ida", "Bo", "Cy"]);
  });

  it("shows your role as a label like everybody's — leaving is on the group card", () => {
    render(<MemberGrid groupRef="aaben" memberCount={3} group={group()} />);
    expect(screen.queryByRole("button", { name: "Medlem" })).toBeNull();
    expect(screen.queryByText("Forlad gruppen")).toBeNull();
  });
});

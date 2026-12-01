import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Group } from "@theta/api-client";
import { GroupRouteLoading } from "../GroupTabLoading";
import { MY_GROUPS_KEY } from "@/lib/hooks/myGroupsKey";

vi.mock("next/navigation", () => ({ usePathname: () => "/grupper/7", useRouter: () => ({ push: vi.fn() }) }));
vi.mock("@/components/GroupHeader", () => ({
  GroupHeader: ({ group }: { group: { name: string } }) => <h1>{group.name}</h1>,
}));
vi.mock("@/components/GroupAdminSidebar", () => ({
  adminNavItem: () => undefined,
}));

const haven = { id: 7, slug: "7", name: "Haven", can: {} } as unknown as Group;

function renderAt(pathname: string, mine: Group[] | undefined) {
  const queryClient = new QueryClient();
  if (mine) queryClient.setQueryData(MY_GROUPS_KEY, mine);
  render(
    <QueryClientProvider client={queryClient}>
      <GroupRouteLoading pathname={pathname} />
    </QueryClientProvider>,
  );
}

describe("a group on its way", () => {
  it("that is in the side menu has its card at once", () => {
    renderAt("/grupper/7/medlemmer", [haven]);
    expect(screen.getByRole("heading", { name: "Haven" })).toBeTruthy();
  });

  it("that is not known draws nothing yet", () => {
    renderAt("/grupper/7/medlemmer", []);
    expect(screen.queryByRole("heading")).toBeNull();
  });

  it("opening a composer draws no card", () => {
    renderAt("/grupper/7/skriv", [haven]);
    expect(screen.queryByRole("heading")).toBeNull();
  });
});

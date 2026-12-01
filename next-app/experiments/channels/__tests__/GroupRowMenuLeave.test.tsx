import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { Group } from "@theta/api-client";
import { GroupRowMenu } from "../GroupRowMenu";

const push = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
  usePathname: () => "/gruppe-kanal/haven",
}));
const leave = vi.fn(async () => null);
let leavePreview: { data?: { alsoLeaves: { name: string }[] }; isError: boolean; isLoading: boolean } = {
  data: { alsoLeaves: [] },
  isError: false,
  isLoading: false,
};
vi.mock("@/lib/hooks/useMembers", () => ({
  useLeaveGroup: () => ({ mutateAsync: leave, isPending: false }),
  useLeavePreview: () => leavePreview,
  useSetFavourite: () => ({ mutate: vi.fn() }),
}));

const group = (id: number, slug: string) =>
  ({
    id,
    slug,
    name: slug,
    isFavourite: false,
    parentGroup: null,
    ancestors: [],
    depth: 1,
    audience: null,
    can: { administer: false, leave: true },
  }) as unknown as Group;

describe("GroupRowMenu — leaving", () => {
  it("drops the group from the sidebar's list before landing, so the landing page cannot send you back into it", async () => {
    const client = new QueryClient();
    const haven = group(1, "haven");
    client.setQueryData(["v1", "groups", "mine"], [haven, group(2, "have")]);
    render(
      <QueryClientProvider client={client}>
        <GroupRowMenu group={haven} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /haven/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Forlad|Leave/ }));
    fireEvent.click(await screen.findByRole("button", { name: /^(Forlad gruppen|Leave group)$/ }));

    await waitFor(() => expect(push).toHaveBeenCalledWith("/gruppe-kanal"));
    expect(client.getQueryData<Group[]>(["v1", "groups", "mine"])?.map((g) => g.slug)).toEqual(["have"]);
  });

  it("says which members-only sub-groups it also leaves (D8), as the group header's dialog does", async () => {
    leavePreview = { data: { alsoLeaves: [{ name: "Udvalg" }, { name: "Kasse" }] }, isError: false, isLoading: false };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <GroupRowMenu group={group(3, "haven")} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /haven/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Forlad|Leave/ }));
    expect(await screen.findByText(/(Du forlader også|You also leave) Udvalg (og|and) Kasse\./)).toBeTruthy();
  });

  it("waits for that read, and says so when it fails", async () => {
    leavePreview = { data: undefined, isError: false, isLoading: true };
    const client = new QueryClient();
    const { rerender } = render(
      <QueryClientProvider client={client}>
        <GroupRowMenu group={group(4, "haven")} />
      </QueryClientProvider>,
    );
    fireEvent.click(screen.getByRole("button", { name: /haven/ }));
    fireEvent.click(await screen.findByRole("menuitem", { name: /Forlad|Leave/ }));
    const confirm = await screen.findByRole("button", { name: /^(Forlad gruppen|Leave group)$/ });
    expect((confirm as HTMLButtonElement).disabled).toBe(true);

    leavePreview = { data: undefined, isError: true, isLoading: false };
    rerender(
      <QueryClientProvider client={client}>
        <GroupRowMenu group={group(4, "haven")} />
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/(Vi kunne ikke se|We could not check)/)).toBeTruthy();
    expect((screen.getByRole("button", { name: /^(Forlad gruppen|Leave group)$/ }) as HTMLButtonElement).disabled).toBe(false);
  });
});

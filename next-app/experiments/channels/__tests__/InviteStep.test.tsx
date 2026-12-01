import { describe, it, expect, beforeEach, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { Group, UserSummary } from "@theta/api-client";
import { InviteStep } from "../NewGroupDialog";

const person = (id: number, name: string) =>
  ({ id, name, avatar: { small: null } }) as unknown as UserSummary;
const people = [person(2, "Anna"), person(3, "Bo")];

const invite = vi.fn();
vi.mock("@/lib/hooks/useInvites", () => ({ useCreateInvite: () => ({ mutateAsync: invite }) }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ data: { id: 1 } }) }));
vi.mock("@/lib/hooks/useRecipientSearch", () => ({ useRecipientSearch: () => ({ results: people }) }));
vi.mock("@/lib/hooks/useMembers", () => ({ useV1Members: () => ({}), flatMembers: () => [] }));

const group = { id: 9, slug: "ny", name: "Ny" } as unknown as Group;

beforeEach(() => {
  invite.mockReset();
});

describe("InviteStep", () => {
  it("after a partial failure, trying again invites only the people whose invite failed", async () => {
    const onDone = vi.fn();
    // Bo's first invite fails (a 429, say); every other call succeeds.
    invite.mockImplementation(async ({ userId }: { userId: number }) => {
      if (userId === 3 && invite.mock.calls.length <= 2) throw new Error("429");
    });
    render(<InviteStep group={group} onDone={onDone} />);
    fireEvent.click(screen.getByRole("checkbox", { name: /Anna/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: /Bo/ }));
    fireEvent.click(screen.getByRole("button", { name: /^Invite/ }));
    await screen.findByRole("alert");

    fireEvent.click(screen.getByRole("button", { name: /^Invite/ }));
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(invite.mock.calls.map(([arg]) => arg.userId)).toEqual([2, 3, 3]);
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ThetaError, type Group } from "@theta/api-client";

/**
 * D5 / D17 (OSO-1452): "Hvem kan finde og blive medlem?" in a sub-group's
 * settings, one question for the audience and the level, and the one dialog
 * each change asks with: the flip preview that names who switching to
 * members-only removes, or the privacy warning.
 */

const mutate = vi.hoisted(() => vi.fn());
const fetchPreview = vi.hoisted(() => vi.fn());
const pending = vi.hoisted(() => ({ value: false }));

vi.mock("@/lib/hooks/useGroups", () => ({
  useUpdateGroup: () => ({ mutateAsync: mutate, isPending: pending.value }),
  useAudiencePreviewFetcher: () => fetchPreview,
}));

import { AudienceSetting, previewIsEmpty } from "../AudienceSetting";
import { currentNotice } from "@/lib/notice";

type Preview = Parameters<typeof previewIsEmpty>[0];

const empty: Preview = { removed: [], removedCount: 0, descendantRemovedCount: 0, withdrawnInviteCount: 0, actorRemoved: false };
const user = (id: number, name: string) => ({ id, name }) as Preview["removed"][number]["user"];

function subGroup(over: Partial<Group> = {}): Group {
  return {
    slug: "udvalg",
    name: "Udvalg",
    depth: 2,
    audience: "open",
    privacyLevel: "public_group",
    ancestors: [{ id: 1, slug: "horne", name: "Horne Land", depth: 1 }],
    ...over,
  } as Group;
}

beforeEach(() => {
  mutate.mockReset();
  // `mutateAsync`: the saved group, after its `onSuccess`.
  mutate.mockImplementation((_body, opts: { onSuccess?: () => void }) => {
    opts.onSuccess?.();
    return Promise.resolve({});
  });
  fetchPreview.mockReset();
  pending.value = false;
});

const radio = (name: string) => screen.getByRole("radio", { name });
const MEMBERS = "Medlemmer af Horne Land";
const membersOnly = () => radio(MEMBERS);

describe("who can find and join a sub-group, in its settings", () => {
  it("shows each saved pair as its answer, the parent named from the ancestors", () => {
    const cases = [
      [{ audience: "members_only", privacyLevel: "public_group" }, MEMBERS],
      [{ audience: "members_only", privacyLevel: "private_group" }, "Medlemmer af Horne Land, efter godkendelse"],
      [{ audience: "open", privacyLevel: "public_group" }, "Alle på Theta"],
      [{ audience: "open", privacyLevel: "private_group" }, "Alle på Theta, efter godkendelse"],
      [{ audience: "members_only", privacyLevel: "secret_group" }, "Kun inviterede"],
      // An older sub-group saved open + Skjult: shown as the hidden answer.
      [{ audience: "open", privacyLevel: "secret_group" }, "Kun inviterede"],
    ] as const;
    for (const [pair, answer] of cases) {
      const { unmount } = render(<AudienceSetting group={subGroup(pair)} />);
      expect(screen.getByRole("group", { name: "Hvem kan finde og blive medlem?" })).toBeInTheDocument();
      expect(screen.getAllByRole("radio").filter((r) => (r as HTMLInputElement).checked)).toEqual([radio(answer)]);
      unmount();
    }
    render(<AudienceSetting group={subGroup()} />);
    expect(radio("Alle på Theta")).toHaveAccessibleDescription("Alle kan finde gruppen i Udforsk, læse med og blive medlem.");
  });

  it("says 'overgruppen' when the viewer may not see the direct parent", () => {
    render(<AudienceSetting group={subGroup({ depth: 3, ancestors: [{ id: 1, slug: "horne", name: "Horne Land", depth: 1 }] as Group["ancestors"] })} />);
    expect(radio("Medlemmer af overgruppen")).toBeInTheDocument();
    expect(radio("Medlemmer af overgruppen, efter godkendelse")).toBeInTheDocument();
  });

  it("writes only the audience, at once, when only it opens: it removes nobody", () => {
    render(<AudienceSetting group={subGroup({ audience: "members_only" })} />);
    fireEvent.click(radio("Alle på Theta"));
    expect(fetchPreview).not.toHaveBeenCalled();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(mutate).toHaveBeenCalledWith({ audience: "open" }, expect.anything());
    // Saved on its own, apart from "Gem indstillinger": said in the live notice.
    expect(currentNotice()?.text).toBe("Gemt: Alle på Theta.");
  });

  it("asks with the privacy warning for a level change, and sends only the level", async () => {
    render(<AudienceSetting group={subGroup({ audience: "members_only" })} />);
    fireEvent.click(radio("Medlemmer af Horne Land, efter godkendelse"));
    expect(fetchPreview).not.toHaveBeenCalled();
    const dialog = screen.getByRole("dialog");
    expect(dialog).toHaveAccessibleDescription(
      "Gruppen bliver privat. Nye medlemmer kræver godkendelse, men gruppen er stadig synlig i gruppelisten.",
    );
    expect(mutate).not.toHaveBeenCalled();
    fireEvent.click(within(dialog).getByRole("button", { name: "Skift synlighed" }));
    expect(mutate).toHaveBeenCalledWith({ privacyLevel: "private_group" }, expect.anything());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(currentNotice()?.text).toBe("Gemt: Medlemmer af Horne Land, efter godkendelse.");
  });

  it("turns approval off with a public answer, as the answer says (review #908)", () => {
    render(<AudienceSetting group={subGroup({ audience: "members_only", privacyLevel: "private_group", requiresApproval: true })} />);
    fireEvent.click(radio(MEMBERS));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Skift synlighed" }));
    expect(mutate).toHaveBeenCalledWith({ privacyLevel: "public_group", requiresApproval: false }, expect.anything());
  });

  it("keeps an older open + Skjult group's audience when only its level changes", () => {
    render(<AudienceSetting group={subGroup({ audience: "open", privacyLevel: "secret_group" })} />);
    fireEvent.click(radio("Alle på Theta"));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Skift synlighed" }));
    expect(mutate).toHaveBeenCalledWith({ privacyLevel: "public_group" }, expect.anything());
  });

  it("asks ONE dialog when an answer changes both, in the members-only Offentlig words (D4)", async () => {
    fetchPreview.mockResolvedValue(empty);
    render(<AudienceSetting group={subGroup({ audience: "open", privacyLevel: "private_group" })} />);
    fireEvent.click(membersOnly());
    const dialog = await screen.findByRole("dialog");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(dialog).toHaveAccessibleDescription(
      "Gruppen bliver offentlig for medlemmer af Horne Land. De kan nu se og deltage i gruppen uden godkendelse.",
    );
    fireEvent.click(within(dialog).getByRole("button", { name: "Skift synlighed" }));
    // One PATCH with both: the route writes them in one transaction.
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith({ audience: "members_only", privacyLevel: "public_group" }, expect.anything());
  });

  it("lets the flip dialog win when the switch removes people, and says the new level there", async () => {
    fetchPreview.mockResolvedValue({ ...empty, removed: [{ user: user(1, "Ada"), status: "active" }], removedCount: 1 });
    render(<AudienceSetting group={subGroup()} />);
    fireEvent.click(radio("Kun inviterede"));
    const dialog = await screen.findByRole("dialog");
    expect(screen.getAllByRole("dialog")).toHaveLength(1);
    expect(within(dialog).getByText("Skift til kun medlemmer af Horne Land?")).toBeInTheDocument();
    expect(within(dialog).getByText("Ada")).toBeInTheDocument();
    expect(
      within(dialog).getByText("Gruppen bliver skjult. Den vises ikke i søgning og forslag. Kun dem med linket kan finde den."),
    ).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole("button", { name: "Skift og fjern 1" }));
    expect(mutate).toHaveBeenCalledWith(
      { audience: "members_only", privacyLevel: "secret_group", confirmRemovals: true },
      expect.anything(),
    );
  });

  it("keeps the radios enabled while it saves or checks, so focus stays put, and ignores input meanwhile", async () => {
    let resolve: (p: Preview) => void = () => {};
    fetchPreview.mockReturnValue(new Promise<Preview>((r) => (resolve = r)));
    render(<AudienceSetting group={subGroup()} />);
    membersOnly().focus();
    fireEvent.click(membersOnly());

    expect(await screen.findByText("Tjekker, hvem det gælder...")).toBeInTheDocument();
    expect(membersOnly()).toBeEnabled();
    expect(membersOnly()).toHaveFocus();
    fireEvent.click(membersOnly());
    expect(fetchPreview).toHaveBeenCalledTimes(1);
    resolve(empty);
    await waitFor(() => expect(mutate).toHaveBeenCalledTimes(1));
  });

  it("asks the server first, and switches at once when nobody would go", async () => {
    fetchPreview.mockResolvedValue(empty);
    render(<AudienceSetting group={subGroup()} />);
    fireEvent.click(membersOnly());
    await waitFor(() => expect(mutate).toHaveBeenCalledWith({ audience: "members_only" }, expect.anything()));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(currentNotice()?.text).toBe("Gemt: Medlemmer af Horne Land.");
  });

  it("names who goes, counts the rest, and confirms with confirmRemovals", async () => {
    fetchPreview.mockResolvedValue({
      removed: [
        { user: user(1, "Ada"), status: "active" },
        { user: user(2, "Bo"), status: "active" },
        { user: user(3, "Cy"), status: "pending" },
        { user: user(4, "Di"), status: "invited" },
      ],
      removedCount: 4,
      descendantRemovedCount: 3,
      withdrawnInviteCount: 1,
      actorRemoved: false,
    } satisfies Preview);
    render(<AudienceSetting group={subGroup()} />);
    fireEvent.click(membersOnly());

    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByText("Skift til kun medlemmer af Horne Land?")).toBeInTheDocument();
    expect(within(dialog).getByText("Disse medlemmer er ikke med i Horne Land og bliver fjernet fra gruppen:")).toBeInTheDocument();
    expect(within(dialog).getByText("Ada")).toBeInTheDocument();
    expect(within(dialog).getByText("Bo")).toBeInTheDocument();
    // Applicants and invitations are counted, not named.
    expect(within(dialog).queryByText("Cy")).not.toBeInTheDocument();
    expect(
      within(dialog).getByText(
        "1 ansøgning og 2 invitationer trækkes også tilbage. 3 medlemskaber i undergrupper fjernes også.",
      ),
    ).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();

    // Read out as it opens: the list is the dialog's description.
    expect(dialog).toHaveAccessibleDescription(/Ada[^]*Bo[^]*trækkes også tilbage/);

    // A double click: one PATCH.
    const confirm = within(dialog).getByRole("button", { name: "Skift og fjern 4" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(mutate).toHaveBeenCalledTimes(1);
    expect(mutate).toHaveBeenCalledWith({ audience: "members_only", confirmRemovals: true }, expect.anything());
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(currentNotice()?.text).toBe("Gemt: Medlemmer af Horne Land.");
  });

  it("closing the dialog sends nothing", async () => {
    fetchPreview.mockResolvedValue({ ...empty, removed: [{ user: user(1, "Ada"), status: "active" }], removedCount: 1 });
    render(<AudienceSetting group={subGroup()} />);
    fireEvent.click(membersOnly());
    const dialog = await screen.findByRole("dialog");
    fireEvent.click(within(dialog).getByRole("button", { name: /Luk/ }));
    await waitFor(() => expect(screen.queryByRole("dialog")).not.toBeInTheDocument());
    expect(mutate).not.toHaveBeenCalled();
  });

  it("says 'og N mere' for the people past the named ones", async () => {
    fetchPreview.mockResolvedValue({ ...empty, removed: [{ user: user(1, "Ada"), status: "active" }], removedCount: 101 });
    render(<AudienceSetting group={subGroup()} />);
    fireEvent.click(membersOnly());
    expect(await screen.findByText("og 100 mere")).toBeInTheDocument();
  });

  it("reads the preview again when the server says it changed (409)", async () => {
    fetchPreview
      .mockResolvedValueOnce({ ...empty, removed: [{ user: user(1, "Ada"), status: "active" }], removedCount: 1 })
      .mockResolvedValueOnce({
        ...empty,
        removed: [{ user: user(1, "Ada"), status: "active" }, { user: user(5, "Eva"), status: "active" }],
        removedCount: 2,
      });
    mutate.mockImplementation((_body, opts: { onError: (e: unknown) => void }) => {
      const err = new ThetaError({ code: "audienceChangeRemovesMembers", message: "x", status: 409 });
      opts.onError(err);
      return Promise.reject(err);
    });
    render(<AudienceSetting group={subGroup()} />);
    fireEvent.click(membersOnly());
    fireEvent.click(await screen.findByRole("button", { name: "Skift og fjern 1" }));
    expect(await screen.findByText("Eva")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Skift og fjern 2" })).toBeInTheDocument();
  });

  it("tells an admin outside the parent why they cannot, with no button to try (P16)", async () => {
    fetchPreview.mockResolvedValue({ ...empty, removed: [{ user: user(7, "Mig"), status: "active" }], removedCount: 1, actorRemoved: true });
    render(<AudienceSetting group={subGroup()} />);
    fireEvent.click(membersOnly());
    const dialog = await screen.findByRole("dialog");
    expect(within(dialog).getByRole("alert")).toHaveTextContent(
      "Du er ikke medlem af Horne Land, så du kan ikke gøre gruppen kun for dens medlemmer.",
    );
    expect(within(dialog).queryByRole("button", { name: /Skift/ })).not.toBeInTheDocument();
  });

  it("shows the server's refusal when the switch fails", async () => {
    mutate.mockImplementation((_body, opts: { onError: (e: unknown) => void }) => {
      const err = new ThetaError({ code: "forbidden", message: "Det må du ikke.", status: 403 });
      opts.onError(err);
      return Promise.reject(err);
    });
    render(<AudienceSetting group={subGroup({ audience: "members_only" })} />);
    fireEvent.click(radio("Alle på Theta"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Det må du ikke.");
  });
});

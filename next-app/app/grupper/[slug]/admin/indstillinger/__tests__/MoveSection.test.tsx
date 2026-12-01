import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { ThetaError, type Group } from "@theta/api-client";

/**
 * D13 (OSO-1361): "Flyt gruppen" in a group's settings: detach a sub-group, or
 * move a group under another, each confirmed from the server's dry run.
 */

const moveMutate = vi.hoisted(() => vi.fn());
const movePending = vi.hoisted(() => ({ value: false, error: null as unknown }));
const preview = vi.hoisted(() => vi.fn());
const targets = vi.hoisted(() => vi.fn());
const notice = vi.hoisted(() => vi.fn());

vi.mock("@/lib/hooks/useGroups", () => ({
  useMoveGroup: () => ({
    mutateAsync: moveMutate,
    isPending: movePending.value,
    isError: movePending.error != null,
    error: movePending.error,
  }),
  useMovePreview: (...args: unknown[]) => preview(...args),
  useMoveTargets: (...args: unknown[]) => targets(...args),
}));
vi.mock("@/lib/hooks/useDebounced", () => ({ useDebounced: (v: string) => v }));
vi.mock("@/lib/notice", () => ({ showNotice: notice }));

import { MoveSection } from "../MoveSection";

function g(over: Partial<Group> = {}): Group {
  return {
    id: 5,
    slug: "udvalg",
    name: "Udvalg",
    depth: 2,
    privacyLevel: "private_group",
    ancestors: [{ id: 1, slug: "horne", name: "Horne Land", depth: 1 }],
    can: { administer: true, move: true },
    ...over,
  } as Group;
}

const ok = (data: unknown) => ({ data, isLoading: false, isError: false, isSuccess: true, error: null });

beforeEach(() => {
  moveMutate.mockReset();
  moveMutate.mockResolvedValue({});
  movePending.value = false;
  movePending.error = null;
  preview.mockReset();
  preview.mockImplementation((_ref: string, move: unknown) =>
    move ? ok({ audience: null, removedCount: 0, actorRemoved: false }) : { data: undefined, isLoading: false, isError: false },
  );
  targets.mockReset();
  targets.mockReturnValue(ok([]));
  notice.mockReset();
});

describe("Flyt gruppen: where the group sits", () => {
  it("is not called Placering, the location field's name", () => {
    render(<MoveSection group={g()} />);
    expect(screen.getByRole("heading", { name: "Flyt gruppen" })).toBeInTheDocument();
  });

  it("says where a sub-group sits, by the visible path", () => {
    render(<MoveSection group={g({ depth: 3, ancestors: [{ id: 1, slug: "h", name: "Horne Land", depth: 1 }, { id: 2, slug: "u", name: "Udvalg", depth: 2 }] as Group["ancestors"] })} />);
    expect(screen.getByText("Gruppen ligger under Horne Land › Udvalg.")).toBeInTheDocument();
  });

  it("offers no detach to a top-level group, only the move", () => {
    render(<MoveSection group={g({ depth: 1, ancestors: [] })} />);
    expect(screen.getByText("Gruppen ligger ikke under en anden gruppe.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gør til selvstændig gruppe" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Flyt under en anden gruppe" })).toBeInTheDocument();
  });
});

describe("Gør til selvstændig gruppe", () => {
  it("asks the level, prefilled with the current one, and warns when it becomes Offentlig", () => {
    render(<MoveSection group={g()} />);
    fireEvent.click(screen.getByRole("button", { name: "Gør til selvstændig gruppe" }));
    const dialog = screen.getByRole("dialog");
    expect(within(dialog).getByRole("radio", { name: "Privat" })).toBeChecked();
    expect(within(dialog).queryByText("Gruppen bliver synlig for alle")).not.toBeInTheDocument();
    const status = within(dialog).getAllByRole("status")[0]!;
    // The dry run is for exactly this move.
    expect(preview).toHaveBeenLastCalledWith("udvalg", { parentGroupId: null, privacyLevel: "private_group" });

    fireEvent.click(within(dialog).getByRole("radio", { name: "Offentlig" }));
    // In a live region that was there before, so it is read out as it appears.
    expect(status).toHaveTextContent("Gruppen bliver synlig for alle");
    expect(preview).toHaveBeenLastCalledWith("udvalg", { parentGroupId: null, privacyLevel: "public_group" });

    const confirm = within(dialog).getByRole("button", { name: "Gør selvstændig" });
    fireEvent.click(confirm);
    fireEvent.click(confirm);
    expect(moveMutate).toHaveBeenCalledTimes(1);
    expect(moveMutate).toHaveBeenCalledWith({ parentGroupId: null, privacyLevel: "public_group" }, expect.anything());
  });

  it("gives focus back to its button when closed", async () => {
    render(<MoveSection group={g()} />);
    const trigger = screen.getByRole("button", { name: "Gør til selvstændig gruppe" });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: /Luk/ }));
    await waitFor(() => expect(trigger).toHaveFocus());
  });

  it("says how many memberships go before the click", () => {
    preview.mockReturnValue(ok({ audience: null, removedCount: 3, actorRemoved: true }));
    render(<MoveSection group={g()} />);
    fireEvent.click(screen.getByRole("button", { name: "Gør til selvstændig gruppe" }));
    expect(screen.getByText("3 medlemskaber i undergrupper fjernes.")).toBeInTheDocument();
    expect(screen.getByText("Du mister selv et medlemskab ved flytningen.")).toBeInTheDocument();
  });

  it("closes with a notice when moved, and puts the caret on where the group now sits", async () => {
    const detached = g({ depth: 1, ancestors: [], privacyLevel: "public_group" });
    moveMutate.mockImplementation((_body, opts: { onSuccess: (moved: Group) => void }) => {
      opts.onSuccess(detached);
      return Promise.resolve(detached);
    });
    const { rerender } = render(<MoveSection group={g()} />);
    const trigger = screen.getByRole("button", { name: "Gør til selvstændig gruppe" });
    trigger.focus();
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("button", { name: "Gør selvstændig" }));
    expect(notice).toHaveBeenCalledWith("Gruppen er flyttet.");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    // The cached copy still says the old place: a screen reader is not sent there.
    expect(screen.getByText("Gruppen ligger under Horne Land.")).not.toHaveFocus();
    rerender(<MoveSection group={detached} />);
    // Not the page body: a detached group's trigger is gone.
    await waitFor(() => expect(screen.getByText("Gruppen ligger ikke under en anden gruppe.")).toHaveFocus());
  });

  it("puts the caret on the place at once when the move changed nothing", async () => {
    const same = g();
    moveMutate.mockImplementation((_body, opts: { onSuccess: (moved: Group) => void }) => {
      opts.onSuccess(same);
      return Promise.resolve(same);
    });
    render(<MoveSection group={same} />);
    fireEvent.click(screen.getByRole("button", { name: "Gør til selvstændig gruppe" }));
    fireEvent.click(screen.getByRole("button", { name: "Gør selvstændig" }));
    await waitFor(() => expect(screen.getByText("Gruppen ligger under Horne Land.")).toHaveFocus());
  });
});

describe("Flyt under en anden gruppe", () => {
  const target = {
    id: 9,
    slug: "skole",
    name: "Skolen",
    ancestors: [{ id: 8, slug: "by", name: "Byen", depth: 1 }],
  } as unknown as Group;

  it("lists the targets with their paths, and shows what the move does before confirming", () => {
    targets.mockReturnValue(ok([target]));
    preview.mockImplementation((_ref: string, move: unknown) =>
      move ? ok({ audience: "members_only", removedCount: 2, actorRemoved: false }) : { data: undefined, isLoading: false, isError: false },
    );
    render(<MoveSection group={g()} />);
    fireEvent.click(screen.getByRole("button", { name: "Flyt under en anden gruppe" }));
    // An admin of the group: the list comes without a search.
    expect(targets).toHaveBeenLastCalledWith("udvalg", "", { enabled: true });

    fireEvent.click(screen.getByRole("option", { name: /Skolen/ }));
    // The picked row is gone: the caret is on the way back, not the page body.
    expect(screen.getByRole("button", { name: "Vælg en anden gruppe" })).toHaveFocus();
    expect(preview).toHaveBeenLastCalledWith("udvalg", { parentGroupId: 9, privacyLevel: null });
    expect(screen.getByText("Gruppen bliver kun for medlemmer af Skolen.")).toBeInTheDocument();
    expect(screen.getByText("2 medlemskaber i undergrupper fjernes.")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Flyt" }));
    expect(moveMutate).toHaveBeenCalledWith({ parentGroupId: 9 }, expect.anything());
  });

  it("explains a group that stays open (D13 mirrors D5)", () => {
    targets.mockReturnValue(ok([target]));
    preview.mockImplementation((_ref: string, move: unknown) =>
      move ? ok({ audience: "open", removedCount: 0, actorRemoved: false }) : { data: undefined, isLoading: false, isError: false },
    );
    render(<MoveSection group={g()} />);
    fireEvent.click(screen.getByRole("button", { name: "Flyt under en anden gruppe" }));
    fireEvent.click(screen.getByRole("option", { name: /Skolen/ }));
    expect(
      screen.getByText("Gruppen forbliver åben for alle."),
    ).toBeInTheDocument();
  });

  it("says a members-only group becomes open, not that it stays open (D4)", () => {
    targets.mockReturnValue(ok([target]));
    preview.mockImplementation((_ref: string, move: unknown) =>
      move ? ok({ audience: "open", removedCount: 0, actorRemoved: false }) : { data: undefined, isLoading: false, isError: false },
    );
    render(<MoveSection group={g({ audience: "members_only" })} />);
    fireEvent.click(screen.getByRole("button", { name: "Flyt under en anden gruppe" }));
    fireEvent.click(screen.getByRole("option", { name: /Skolen/ }));
    expect(screen.getByText("Gruppen bliver åben for alle.")).toBeInTheDocument();
    expect(screen.queryByText("Gruppen forbliver åben for alle.")).toBeNull();
  });

  it("shows the server's refusal (too deep) and no way to confirm", () => {
    targets.mockReturnValue(ok([target]));
    preview.mockImplementation((_ref: string, move: unknown) =>
      move
        ? {
            data: undefined,
            isLoading: false,
            isError: true,
            error: new ThetaError({ code: "groupTooDeep", message: "Grupper kan højst ligge i 3 niveauer.", status: 422 }),
          }
        : { data: undefined, isLoading: false, isError: false },
    );
    render(<MoveSection group={g()} />);
    fireEvent.click(screen.getByRole("button", { name: "Flyt under en anden gruppe" }));
    fireEvent.click(screen.getByRole("option", { name: /Skolen/ }));
    expect(screen.getByRole("alert")).toHaveTextContent("Grupper kan højst ligge i 3 niveauer.");
    expect(screen.getByRole("button", { name: "Flyt" })).toBeDisabled();
  });

  it("lists a group that cannot be picked greyed out, with why, in the groups search (OSO-1572)", () => {
    const deep = { id: 11, slug: "dyb", name: "Dyb", ancestors: [], unavailableReason: "tooDeep" };
    const later = { id: 12, slug: "ny", name: "Ny", ancestors: [], unavailableReason: "someNewReason" };
    targets.mockReturnValue(ok([{ ...target, unavailableReason: null }, deep, later]));
    render(<MoveSection group={g()} />);
    fireEvent.click(screen.getByRole("button", { name: "Flyt under en anden gruppe" }));
    // Why a group they do not administer is not there.
    const field = screen.getByRole("combobox", { name: "Søg efter en gruppe" });
    expect(field).toHaveAccessibleDescription("Du kan kun flytte under grupper, du er admin af.");
    // The path over the name, read after it.
    const skolen = screen.getByRole("option", { name: /Skolen/ });
    expect(skolen).not.toHaveAttribute("aria-disabled");
    expect(skolen).toHaveTextContent("Undergruppe af Byen");
    const tooDeep = screen.getByRole("option", { name: /Dyb/ });
    expect(tooDeep).toHaveAttribute("aria-disabled", "true");
    expect(tooDeep).toHaveTextContent(
      "Grupper der allerede er undergrupper til undergrupper kan ikke have undergrupper (maks tre niveauer)",
    );
    // A reason this build does not know is still a no.
    expect(screen.getByRole("option", { name: /Ny/ })).toHaveTextContent("Kan ikke vælges");
    fireEvent.click(tooDeep);
    expect(preview).toHaveBeenLastCalledWith("udvalg", null);
  });

  it("lists platform staff's own groups without a search, as anybody's (OSO-1572)", () => {
    render(<MoveSection group={g({ can: { administer: false, move: true } as Group["can"] })} />);
    fireEvent.click(screen.getByRole("button", { name: "Flyt under en anden gruppe" }));
    expect(targets).toHaveBeenLastCalledWith("udvalg", "", { enabled: true });
    fireEvent.change(screen.getByRole("combobox", { name: "Søg efter en gruppe" }), { target: { value: "sko" } });
    expect(targets).toHaveBeenLastCalledWith("udvalg", "sko", { enabled: true });
  });

  it("says so when there is nowhere to move it", () => {
    render(<MoveSection group={g()} />);
    fireEvent.click(screen.getByRole("button", { name: "Flyt under en anden gruppe" }));
    expect(screen.getByText("Der er ingen grupper, gruppen kan flyttes ind under.")).toBeInTheDocument();
  });
});

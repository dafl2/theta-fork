import { describe, it, expect, vi, beforeEach } from "vitest";
import { fireEvent, render, screen, waitFor, act } from "@testing-library/react";
import type { Notification } from "@/lib/hooks/useNotifications";
import type { NotificationMuteOptions } from "@/lib/hooks/useNotificationMutes";

const { markRead, markUnread, remove, save, notice, muteOptions, saveError } = vi.hoisted(() => ({
  markRead: vi.fn(),
  markUnread: vi.fn(),
  remove: vi.fn(),
  save: vi.fn(),
  notice: vi.fn(),
  muteOptions: { value: null as unknown },
  saveError: { value: null as unknown },
}));

vi.mock("@/lib/hooks/useNotifications", () => ({
  useMarkNotificationRead: () => markRead,
  useMarkNotificationUnread: () => markUnread,
  useDeleteNotification: () => remove,
}));
vi.mock("@/lib/hooks/useNotificationMutes", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/hooks/useNotificationMutes")>()),
  useNotificationMuteOptions: () => ({ isFetchedAfterMount: true, ...(muteOptions.value as object) }),
  useUpdateNotificationMuteOptions: () => ({
    mutate: save,
    isPending: false,
    isError: saveError.value !== null,
    error: saveError.value,
  }),
}));
vi.mock("@/lib/notice", () => ({ showNotice: notice }));

import { NotificationRowMenu } from "../NotificationRowMenu";
import { NotificationMuteDialog } from "../NotificationMuteDialog";

function n(over: Partial<Notification> = {}): Notification {
  return {
    id: 7,
    groupedIds: [7, 8],
    isRead: false,
    text: "Ida reagerede på dit opslag",
    can: { markRead: true, delete: true, muteOptions: true },
    ...over,
  } as Notification;
}

beforeEach(() => {
  for (const f of [markRead, markUnread, remove, save, notice]) f.mockReset();
  saveError.value = null;
});

const open = () =>
  fireEvent.click(screen.getByRole("button", { name: "Handlinger for notifikationen: Ida reagerede på dit opslag" }));
const items = () => screen.getAllByRole("menuitem").map((el) => el.textContent);

describe("NotificationRowMenu: which rows, when (OSO-1640)", () => {
  it("an unread row: Markér som læst, Vis mig mindre som dette, Slet", () => {
    render(<NotificationRowMenu n={n()} onShowLess={vi.fn()} />);
    open();
    expect(items()).toEqual(["Markér som læst", "Vis mig mindre som dette", "Slet"]);
  });

  it("a read row offers Markér som ulæst instead", () => {
    render(<NotificationRowMenu n={n({ isRead: true })} onShowLess={vi.fn()} />);
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Markér som ulæst" }));
    expect(markUnread).toHaveBeenCalledWith(7, [7, 8]);
  });

  it("leaves out what the server says no to: a moderation notice is not offered less of", () => {
    render(
      <NotificationRowMenu n={n({ can: { markRead: false, delete: true, muteOptions: false } })} onShowLess={vi.fn()} />,
    );
    open();
    expect(items()).toEqual(["Slet"]);
  });

  it("Vis mig mindre som dette hands over to the caller's dialog", () => {
    const onShowLess = vi.fn();
    render(<NotificationRowMenu n={n()} onShowLess={onShowLess} />);
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Vis mig mindre som dette" }));
    expect(onShowLess).toHaveBeenCalled();
  });

  it("Slet deletes the whole collapsed row and says so", async () => {
    remove.mockResolvedValue(undefined);
    render(<NotificationRowMenu n={n()} onShowLess={vi.fn()} />);
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Slet" }));
    expect(remove).toHaveBeenCalledWith(7, [7, 8]);
    await waitFor(() => expect(notice).toHaveBeenCalledWith("Notifikationen er slettet."));
  });

  it("Slet moves focus to the next row's ⋯, or the one before on the last row", () => {
    remove.mockResolvedValue(undefined);
    const list = () => (
      <div data-notification-list tabIndex={-1}>
        <NotificationRowMenu n={n({ id: 1 as never, text: "En" })} onShowLess={vi.fn()} />
        <NotificationRowMenu n={n({ id: 2 as never, text: "To" })} onShowLess={vi.fn()} />
      </div>
    );
    const deleteFrom = (row: string) => {
      fireEvent.click(screen.getByRole("button", { name: `Handlinger for notifikationen: ${row}` }));
      fireEvent.click(screen.getByRole("menuitem", { name: "Slet" }));
    };
    const { unmount } = render(list());
    deleteFrom("En");
    expect(screen.getByRole("button", { name: "Handlinger for notifikationen: To" })).toHaveFocus();
    unmount();

    render(list());
    deleteFrom("To");
    expect(screen.getByRole("button", { name: "Handlinger for notifikationen: En" })).toHaveFocus();
  });

  it("a failed delete is said", async () => {
    remove.mockRejectedValue(new Error("nope"));
    render(<NotificationRowMenu n={n()} onShowLess={vi.fn()} />);
    open();
    fireEvent.click(screen.getByRole("menuitem", { name: "Slet" }));
    await waitFor(() => expect(notice).toHaveBeenCalledWith("Notifikationen kunne ikke slettes. Prøv igen."));
  });
});

const offered: NotificationMuteOptions = {
  category: { key: "reactions", push: true, inApp: false, email: true },
  post: { id: 42 as never, excerpt: "Fællesspisning på fredag", muted: false },
  event: { id: 3 as never, title: "Loppemarked", muted: true },
  group: { id: 9 as never, name: "Naboerne", muted: false },
};

describe("NotificationMuteDialog", () => {
  it("draws a box for each offer, ticked as it stands now", () => {
    muteOptions.value = { data: offered };
    render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog", { name: "Vis mig mindre som dette" })).toBeInTheDocument();
    const type = screen.getByRole("checkbox", { name: "Reaktioner (alle steder)" }) as HTMLInputElement;
    // In the app off, push and e-mail on: neither ticked nor clear.
    expect(type.checked).toBe(false);
    expect(type.indeterminate).toBe(true);
    expect(screen.getByRole("checkbox", { name: "I appen" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Push" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Dette opslag: “Fællesspisning på fredag”" })).not.toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Begivenheden: Loppemarked" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Gruppen: Naboerne" })).not.toBeChecked();
  });

  it("Gem sends only what changed, unticking turns back on, and then says where every setting is", () => {
    muteOptions.value = { data: offered };
    const onClose = vi.fn();
    save.mockImplementation((_patch, { onSuccess }) => onSuccess());
    render(<NotificationMuteDialog notificationId={7} onClose={onClose} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Reaktioner (alle steder)" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Begivenheden: Loppemarked" }));
    fireEvent.click(screen.getByRole("button", { name: "Gem" }));

    expect(save).toHaveBeenCalledWith({ category: { push: false, email: false }, event: false }, expect.anything());
    expect(onClose).toHaveBeenCalled();
    expect(notice).toHaveBeenCalledWith("Gemt.", {
      href: "/indstillinger/notifikationer",
      label: "Se alle notifikationsindstillinger",
    });
  });

  it("unticking the type puts each channel back as it stood, never all on", () => {
    // E-mail off at the start (reactions' default), push and the app on.
    muteOptions.value = { data: { ...offered, category: { key: "reactions", push: true, inApp: true, email: false } } };
    render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    const type = screen.getByRole("checkbox", { name: "Reaktioner (alle steder)" });
    fireEvent.click(type);
    expect(screen.getByRole("checkbox", { name: "Push" })).toBeChecked();
    fireEvent.click(type);
    expect(screen.getByRole("checkbox", { name: "E-mail" })).toBeChecked();
    expect(screen.getByRole("checkbox", { name: "Push" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Gem" }));
    expect(save).not.toHaveBeenCalled();
  });

  it("unticking turns every channel on when all were off at the start", () => {
    muteOptions.value = { data: { ...offered, category: { key: "reactions", push: false, inApp: false, email: false } } };
    render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("checkbox", { name: "Reaktioner (alle steder)" }));
    fireEvent.click(screen.getByRole("button", { name: "Gem" }));
    expect(save).toHaveBeenCalledWith({ category: { push: true, inApp: true, email: true } }, expect.anything());
  });

  it("Slå fra for is unfolded when only some were off, and stays put while ticking", () => {
    muteOptions.value = { data: offered };
    render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    const fold = screen.getByText("Slå fra for").closest("details")!;
    expect(fold.open).toBe(true);
    fireEvent.click(screen.getByRole("checkbox", { name: "Push" }));
    fireEvent.click(screen.getByRole("checkbox", { name: "E-mail" }));
    expect(fold.open).toBe(true);
  });

  it("a failed Gem is said in the dialog, not behind it", () => {
    muteOptions.value = { data: offered };
    saveError.value = new Error("nope");
    render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    expect(screen.getByRole("dialog")).toContainElement(screen.getByRole("alert"));
    expect(screen.getByRole("alert")).toHaveTextContent("Indstillingerne kunne ikke gemmes. Prøv igen.");
  });

  it("waits for this opening's answer, not what an earlier one left in the cache", () => {
    muteOptions.value = { data: offered, isFetchedAfterMount: false };
    render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    expect(screen.queryByRole("checkbox")).toBeNull();
  });

  it("a refetch under the open dialog moves neither the ticks nor what Gem compares with", () => {
    muteOptions.value = { data: offered };
    const { rerender } = render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    // Push turned off on the settings page meanwhile, and the window refocused.
    muteOptions.value = { data: { ...offered, category: { ...offered.category!, push: false } } };
    act(() => rerender(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />));
    expect(screen.getByRole("checkbox", { name: "Push" })).not.toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Gem" }));
    expect(save).not.toHaveBeenCalled();
  });

  it("Gem with nothing changed writes nothing", () => {
    muteOptions.value = { data: offered };
    const onClose = vi.fn();
    render(<NotificationMuteDialog notificationId={7} onClose={onClose} />);
    fireEvent.click(screen.getByRole("button", { name: "Gem" }));
    expect(save).not.toHaveBeenCalled();
    expect(onClose).toHaveBeenCalled();
  });

  it("has no I appen for messages, which have no bell", () => {
    muteOptions.value = {
      data: { category: { key: "messages", push: true, inApp: null, email: true }, post: null, event: null, group: null },
    };
    render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    expect(screen.getByRole("checkbox", { name: "Beskeder (alle steder)" })).toBeInTheDocument();
    expect(screen.queryByRole("checkbox", { name: "I appen" })).toBeNull();
  });

  it("says so, rather than drawing an empty form, when nothing is offered any more", () => {
    muteOptions.value = { data: { category: null, post: null, event: null, group: null } };
    render(<NotificationMuteDialog notificationId={7} onClose={vi.fn()} />);
    expect(screen.getByText("Der er ikke længere noget at slå fra for denne notifikation.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Gem" })).toBeNull();
  });
});

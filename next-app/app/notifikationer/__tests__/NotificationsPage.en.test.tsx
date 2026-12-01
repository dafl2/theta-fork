import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";

vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useInfiniteScrollRef", () => ({ useInfiniteScrollRef: () => () => {} }));
vi.mock("@/components/TimeAgo", () => ({ TimeAgo: () => null }));
vi.mock("@/components/AvatarStack", () => ({ AvatarStack: () => null }));
vi.mock("@/lib/hooks/useNotifications", () => ({
  useNotifications: () => ({ isLoading: false, data: undefined }),
  notificationsOf: () => [
    {
      id: 1,
      text: "Ida kommenterede dit opslag",
      href: "/p/1",
      isRead: true,
      unreadCount: 0,
      groupedIds: [1],
      excerpt: "Hej",
      createdAt: "2026-09-25T10:00:00Z",
      actor: null,
      otherActors: [],
      can: { markRead: true, delete: true, muteOptions: true },
    },
  ],
  useUnreadNotificationCount: () => 3,
  useMarkNotificationRead: () => () => {},
  useMarkNotificationUnread: () => () => {},
  useMarkAllNotificationsRead: () => () => {},
  useDeleteNotification: () => () => Promise.resolve(),
}));

import NotificationsPage from "../page";

describe("/notifikationer in English", () => {
  it("translates the chrome and leaves the server's sentence alone", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <NotificationsPage />
      </LocaleProvider>,
    );
    expect(screen.getByRole("heading", { name: "Notifications" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Mark all as read" })).toBeInTheDocument();
    // The row's ⋯ (OSO-1640), named by the server's sentence, and its rows.
    fireEvent.click(screen.getByRole("button", { name: "Actions for the notification: Ida kommenterede dit opslag" }));
    expect(screen.getAllByRole("menuitem").map((el) => el.textContent)).toEqual([
      "Mark as unread",
      "Show me less like this",
      "Delete",
    ]);
    expect(screen.getByText("“Hej”")).toBeInTheDocument();
    expect(screen.getByText("Ida kommenterede dit opslag")).toBeInTheDocument();
  });
});

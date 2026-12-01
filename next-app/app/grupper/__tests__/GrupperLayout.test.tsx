import { describe, it, expect, beforeEach, vi } from "vitest";
import { render, screen } from "@testing-library/react";

/**
 * WHICH LEFT COLUMN A `/grupper` PAGE GETS.
 *
 * The side menu, which carries a group's admin menu itself. Channel mode draws
 * its own list instead, and keeps the old sidebar on admin pages only.
 */

const path = vi.hoisted(() => ({ value: "/grupper/alfa" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.value }));

const channelMode = vi.hoisted(() => ({ value: false }));
vi.mock("@/experiments/channels/mode", () => ({ useChannelMode: () => channelMode.value }));

vi.mock("@/components/SideMenu", () => ({ SideMenu: () => <nav data-testid="side-menu" /> }));
vi.mock("@/components/GroupAdminSidebar", () => ({
  UnifiedGroupSidebar: () => <div data-testid="admin-sidebar" />,
}));

import GrupperLayout from "../layout";

const draw = () => render(<GrupperLayout>indhold</GrupperLayout>);

beforeEach(() => {
  path.value = "/grupper/alfa";
  channelMode.value = false;
});

describe("the /grupper left column", () => {
  it.each(["/grupper", "/grupper/alfa", "/grupper/alfa/admin/medlemmer"])(
    "is the side menu on %s",
    (pathname) => {
      path.value = pathname;
      draw();
      expect(screen.getByTestId("side-menu")).toBeInTheDocument();
      expect(screen.queryByTestId("admin-sidebar")).toBeNull();
    },
  );

  it("in channel mode draws neither, except the admin sidebar on admin pages", () => {
    channelMode.value = true;
    const view = draw();
    expect(screen.queryByTestId("side-menu")).toBeNull();
    expect(screen.queryByTestId("admin-sidebar")).toBeNull();
    view.unmount();

    path.value = "/grupper/alfa/admin/medlemmer";
    draw();
    expect(screen.getByTestId("admin-sidebar")).toBeInTheDocument();
    expect(screen.queryByTestId("side-menu")).toBeNull();
  });
});

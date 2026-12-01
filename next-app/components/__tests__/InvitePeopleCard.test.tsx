import { afterEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import type { Group } from "@theta/api-client";

/**
 * OSO-1555: "Inviter folk" on the group page. Admins of a group under five
 * members, to the share view, hidden per group and browser by its X.
 */

vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import { InvitePeopleCard } from "../InvitePeopleCard";

const group = (administer: boolean, memberCount: number, id = 448812345678901) =>
  ({ id, slug: String(id), memberCount, can: { administer } }) as unknown as Group;

afterEach(() => {
  localStorage.clear();
  vi.restoreAllMocks();
});

describe("InvitePeopleCard", () => {
  it("asks an admin of a small group to invite, and opens the share view", () => {
    render(<InvitePeopleCard group={group(true, 1)} />);
    expect(screen.getByRole("heading", { name: "Inviter folk" })).toBeDefined();
    expect(screen.getByRole("link", { name: "Del linket" }).getAttribute("href")).toBe("/grupper/448812345678901/inviter");
  });

  it("is not there for a member, or once the group has five", () => {
    const { container, rerender } = render(<InvitePeopleCard group={group(false, 1)} />);
    expect(container.innerHTML).toBe("");
    rerender(<InvitePeopleCard group={group(true, 5)} />);
    expect(container.innerHTML).toBe("");
  });

  it("stays hidden in this browser once closed, for that group only", () => {
    const first = render(<InvitePeopleCard group={group(true, 2)} />);
    fireEvent.click(screen.getByRole("button", { name: "Skjul" }));
    expect(first.container.innerHTML).toBe("");
    first.unmount();

    expect(render(<InvitePeopleCard group={group(true, 2)} />).container.innerHTML).toBe("");
    render(<InvitePeopleCard group={group(true, 2, 77)} />);
    expect(screen.getByRole("heading", { name: "Inviter folk" })).toBeDefined();
  });

  it("still shows, and still closes, when the browser keeps no site data", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("blocked", "SecurityError");
    });
    const { container } = render(<InvitePeopleCard group={group(true, 1)} />);
    fireEvent.click(screen.getByRole("button", { name: "Skjul" }));
    expect(container.innerHTML).toBe("");
  });
});

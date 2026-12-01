import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("next/navigation", () => ({ usePathname: () => "/admin/feedback" }));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

import { SectionSidebar, SectionMobileNav } from "../SectionMenu";

const items = [
  { href: "/admin", label: "Dashboard", icon: null },
  { href: "/admin/feedback", label: "Feedback log", icon: null },
];

/** A section's first page is also the address the others sit under: only the closest is current. */
describe("a section's menu", () => {
  it("marks only the page you are on, on a computer", () => {
    render(<SectionSidebar id="h" heading="Administration" items={items} />);
    expect(screen.getByRole("heading", { level: 1, name: "Administration" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "Feedback log" }).getAttribute("aria-current")).toBe("page");
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("aria-current")).toBeNull();
  });

  it("and on a phone", () => {
    render(<SectionMobileNav heading="Administration" items={items} />);
    expect(screen.getByRole("link", { name: "Feedback log" }).getAttribute("data-active")).toBe("true");
    expect(screen.getByRole("link", { name: "Dashboard" }).getAttribute("data-active")).toBe("false");
  });
});

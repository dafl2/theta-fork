import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { withModerationReturn, moderationQueueHref } from "@/lib/moderationReturn";

vi.mock("next/navigation", () => ({ useRouter: () => ({ back: vi.fn() }), usePathname: () => null }));
vi.mock("next/link", () => ({
  __esModule: true,
  default: ({ href, children, ...rest }: { href: string; children: React.ReactNode; [k: string]: unknown }) => (
    <a href={href} {...rest}>{children}</a>
  ),
}));

const { BackToModeration } = await import("../BackToModeration");

describe("the way back from \"Vis i kontekst\"", () => {
  it("marks the link with the queue and tab, before any #fragment", () => {
    expect(withModerationReturn("/grupper/a/opslag/7#kommentar-9", { groupRef: "a", tab: "dismissed" })).toBe(
      "/grupper/a/opslag/7?fra=moderering&gruppe=a&fane=dismissed#kommentar-9",
    );
    expect(withModerationReturn("/begivenheder/3/opslag/7", { groupRef: "a", tab: null })).toBe(
      "/begivenheder/3/opslag/7?fra=moderering&gruppe=a",
    );
  });

  it("leads back to that queue, on that tab", () => {
    expect(moderationQueueHref({ groupRef: "a", tab: "dismissed" })).toBe("/grupper/a/admin/moderering?fane=dismissed");
    render(<BackToModeration ret={{ groupRef: "a", tab: null }} />);
    const link = screen.getByRole("link", { name: /Indhold & moderering/ });
    expect(link.getAttribute("href")).toBe("/grupper/a/admin/moderering");
  });
});

import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { ChannelFooter } from "../ChannelFooter";

/** OSO-872: react + reply-in-thread in a hover toolbar; the bare footer line is for touch only. */
vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => true }));

function renderFooter(overrides: Partial<Parameters<typeof ChannelFooter>[0]> = {}) {
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={new QueryClient()}>{children}</QueryClientProvider>
  );
  return render(
    <ChannelFooter
      postId={1}
      groupId={1}
      counts={[]}
      onReact={vi.fn()}
      canReact
      canComment
      onBlocked={vi.fn()}
      replyCount={0}
      repliers={[]}
      lastReplyAt="2026-09-29T08:00:00Z"
      onOpenThread={vi.fn()}
      {...overrides}
    />,
    { wrapper },
  );
}

describe("ChannelFooter hover toolbar", () => {
  it("offers react and reply-in-thread, shown on hover or focus with a mouse only", () => {
    renderFooter();
    const bar = screen.getByRole("toolbar", { hidden: true });
    expect(bar.className).toContain("hidden");
    expect(bar.className).toContain("pointer-fine:group-hover/row:flex");
    expect(bar.className).toContain("pointer-fine:group-focus-within/row:flex");
    expect(screen.getByRole("button", { name: "Svar i tråd", hidden: true })).toBeDefined();
  });

  it("keeps the bare '☺+ / Svar' line for touch only on a post with nothing yet", () => {
    renderFooter();
    const line = screen.getByRole("button", { name: "Svar" }).closest("div");
    expect(line?.className).toContain("pointer-fine:hidden");
  });

  it("shows the line everywhere once there are reactions", () => {
    renderFooter({ counts: [{ emoji: "👍", count: 2, url: null, mine: false }] });
    const line = screen.getByRole("button", { name: /👍/ }).closest("div");
    expect(line?.className).not.toContain("pointer-fine:hidden");
  });

  it("hides the lone add chip on desktop when there are replies but no reactions", () => {
    renderFooter({ replyCount: 2 });
    // The chip, not the toolbar's button of the same name.
    const chip = screen.getAllByRole("button", { name: "Tilføj reaktion" }).find((b) => !b.closest('[role="toolbar"]'));
    const line = chip?.closest(".flex-wrap"); // the chip line, past the picker's own wrappers
    expect(line?.className).toContain("pointer-fine:hidden");
  });

  // A non-member may neither react nor comment: the toolbar has nothing for
  // them, so the line's add (their "join to react") must stay on desktop too.
  it("keeps the line on desktop for a reader who may not react", () => {
    renderFooter({ canReact: false, canComment: false });
    expect(screen.queryByRole("toolbar", { hidden: true })).toBeNull();
    const chip = screen.getByRole("button", { name: "Tilføj reaktion" });
    expect(chip.closest(".flex-wrap")?.className).not.toContain("pointer-fine:hidden");
  });
});

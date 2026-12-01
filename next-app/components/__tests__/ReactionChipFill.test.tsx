import { describe, it, expect, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import { ReactionChips } from "../ReactionChips";

vi.mock("@/lib/hooks/useSignedIn", () => ({ useSignedIn: () => true }));
vi.mock("@/lib/hooks/useWhoReacted", () => ({ useWhoReacted: () => ({ data: undefined }) }));
vi.mock("@/components/EmojiReactionPicker", () => ({
  EmojiReactionPicker: ({ children }: { children: React.ReactNode }) => <>{children}</>,
}));

describe("ReactionChips fill", () => {
  it("gives someone else's chip a translucent fill, so it shows on the grey thread panel too", () => {
    render(
      <ReactionChips
        source={{ kind: "post", id: 1 }}
        counts={[{ emoji: "👍", count: 1, url: null, mine: false }]}
        onReact={vi.fn()}
        canReact
      />,
    );
    const chip = screen.getByRole("button", { name: "👍 1" });
    // The thread <aside> is bg-muted: a bg-muted chip on it has no pill at all.
    expect(chip.className.split(/\s+/)).not.toContain("bg-muted");
    expect(chip.className).toContain("bg-foreground/[0.08]");
  });
});

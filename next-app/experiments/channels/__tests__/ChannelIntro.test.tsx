import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Group } from "@theta/api-client";
import { ChannelIntro } from "../ChannelIntro";

/** The channel intro keeps GroupWelcomeCard's rules (OSO-347) in the channel row. */
const group = (over: Partial<Group> & { administer?: boolean }) =>
  ({
    slug: "haven",
    name: "Haven",
    coverImageUrl: null,
    welcomeGreeting: null,
    ...over,
    can: { administer: over.administer ?? false },
  }) as unknown as Group;

describe("ChannelIntro", () => {
  it("greets by default and nudges an admin to write a description", () => {
    render(<ChannelIntro group={group({ administer: true })} />);
    expect(screen.getByRole("heading", { name: /Velkommen til Haven|Welcome to Haven/ })).toBeInTheDocument();
    expect(screen.getByRole("link")).toHaveAttribute("href", "/grupper/haven/admin/indstillinger");
  });

  it("asks for a hello below, not in 'the thread' — in a channel that is the reply panel", () => {
    render(<ChannelIntro group={group({})} />);
    const text = screen.getByText(/Skriv gerne en hilsen|say hello/).textContent ?? "";
    expect(text).toMatch(/herunder\.|below\.$/);
    expect(text).not.toMatch(/tråd|thread/i);
  });

  it("shows the group's own greeting, not the default, when it comes without a rendering", () => {
    render(<ChannelIntro group={group({ welcomeGreeting: "Havens egen hilsen." })} />);
    expect(screen.getByText("Havens egen hilsen.")).toBeInTheDocument();
    expect(screen.queryByText(/Skriv gerne en hilsen|say hello/)).toBeNull();
  });

  it("shows the rendered description (OSO-1226), with no nudge", () => {
    render(
      <ChannelIntro
        group={group({ administer: true, welcomeGreeting: "**Hej**\nmed os", descriptionHtml: "<p><strong>Hej</strong><br />\nmed os</p>" })}
      />,
    );
    expect(screen.getByText("Hej").tagName).toBe("STRONG");
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("does not nudge a member who cannot administer", () => {
    render(<ChannelIntro group={group({})} />);
    expect(screen.queryByRole("link")).toBeNull();
  });
});

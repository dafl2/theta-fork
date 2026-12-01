import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import type { Group } from "@theta/api-client";
import { SuspensionBanner } from "../SuspensionBanner";

/** OSO-1105: over every tab of a group whose member is suspended, and nowhere else. */
function groupWith(viewerMembership: Partial<NonNullable<Group["viewerMembership"]>> | null): Group {
  return {
    viewerMembership: viewerMembership && {
      status: "active",
      role: "member",
      isFavourite: false,
      showWelcome: false,
      suspendedUntil: null,
      suspensionReason: null,
      ...viewerMembership,
    },
  } as unknown as Group;
}

describe("SuspensionBanner", () => {
  it("says until when, as a status, and not why", () => {
    render(
      <SuspensionBanner
        group={groupWith({ suspendedUntil: "2030-10-22T09:26:00.000Z", suspensionReason: "Personangreb" })}
      />,
    );
    expect(screen.getByRole("status").textContent).toContain(
      "Du er suspenderet fra at skrive i gruppen indtil 22. oktober kl. 11.26.",
    );
    expect(screen.queryByText(/Personangreb/)).toBeNull();
  });

  it("draws nothing for a member who is not suspended, or a non-member", () => {
    const { container, rerender } = render(<SuspensionBanner group={groupWith({})} />);
    expect(container.innerHTML).toBe("");
    rerender(<SuspensionBanner group={groupWith(null)} />);
    expect(container.innerHTML).toBe("");
  });
});

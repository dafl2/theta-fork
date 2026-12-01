import { describe, it, expect } from "vitest";
import { render, screen } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";
import {
  GroupNotificationSettings,
  INHERIT_EVERYTHING,
  summaryLabel,
} from "../GroupNotificationSettings";

const defaults = { posts: false, comments: false, events: false, digest: true };

describe("GroupNotificationSettings in English", () => {
  it("asks the two questions and names the switches in English", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <GroupNotificationSettings
          draft={{ ...INHERIT_EVERYTHING, aboutMeOverride: false }}
          defaults={defaults}
          onChange={() => {}}
        />
      </LocaleProvider>,
    );
    expect(screen.getByRole("group", { name: "When do you want Theta notifications?" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "For every new comment" })).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: "When it concerns me" })).toHaveAttribute("aria-checked", "false");
    expect(screen.getByRole("status").textContent).toBe("The group is muted. You get no notifications from it.");
    expect(screen.getByRole("group", { name: "Should the group be in your daily email?" })).toBeInTheDocument();
  });

  it("gives the settings page a summary's name in either language", () => {
    expect(summaryLabel("lydloes", "en")).toBe("Muted");
    expect(summaryLabel("mig", "da")).toBe("Kun når det angår mig");
  });
});

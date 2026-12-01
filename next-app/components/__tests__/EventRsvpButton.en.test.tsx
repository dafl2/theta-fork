import { describe, it, expect } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { LocaleProvider } from "@/lib/i18n/client";
import { EventRsvpButton } from "../EventRsvpButton";

/** The English path: the button, its menu and a full event's hints. */
function renderEn(ui: React.ReactElement) {
  const queryClient = new QueryClient();
  return render(
    <LocaleProvider locale="en" enabled>
      <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
    </LocaleProvider>,
  );
}

describe("EventRsvpButton in English", () => {
  it("offers Going / Interested / Can't go, and says a full event is full", () => {
    renderEn(<EventRsvpButton eventId={1} currentStatus={null} canRsvpGoing={false} />);
    fireEvent.click(screen.getByRole("button", { name: /Sign up/ }));
    expect(screen.getByRole("button", { name: /Going/ })).toHaveAttribute(
      "title",
      "This event is fully booked.",
    );
    expect(screen.getByText("(fully booked)")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Interested" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Can't go" })).toBeInTheDocument();
  });

  it("labels the button with the chosen status", () => {
    renderEn(<EventRsvpButton eventId={1} currentStatus="interested" canRsvpGoing />);
    expect(screen.getByRole("button", { name: "Interested" })).toBeInTheDocument();
  });
});

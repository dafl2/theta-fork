import { beforeEach, describe, it, expect, vi } from "vitest";
import { render, screen, fireEvent } from "@testing-library/react";
import { LocaleProvider } from "@/lib/i18n/client";

/** The create page in English: the start choice, the form and the wizard. */

vi.mock("next/navigation", async () => (await import("./urlNavigation")).navigation);
vi.mock("@/lib/hooks/useTitle", () => ({ useTitle: () => {} }));
vi.mock("@/lib/hooks/useCurrentUser", () => ({ useCurrentUser: () => ({ isLoading: false }) }));
vi.mock("@/lib/hooks/useGroups", () => ({
  useCreateGroup: () => ({ mutateAsync: vi.fn(), reset: vi.fn(), isPending: false, isError: false, isSuccess: false }),
}));
vi.mock("@/lib/hooks/useGroupPage", () => ({ useV1Group: () => ({ data: undefined }) }));
vi.mock("@/lib/hooks/useUpload", () => ({ useUpload: () => ({ isPending: false, mutateAsync: vi.fn() }) }));
vi.mock("@/components/PlaceField", () => ({ PlaceField: () => null }));

import OpretGruppePage from "../page";

// Walks the wizard like page.test.tsx: past the 5s default on a loaded runner (theta-next #229–#231).
describe("/grupper/opret in English", { timeout: 15_000 }, () => {
  beforeEach(() => window.history.replaceState(null, "", "/grupper/opret"));

  it("speaks English throughout", () => {
    render(
      <LocaleProvider locale="en" enabled>
        <OpretGruppePage />
      </LocaleProvider>,
    );

    expect(screen.getByRole("heading", { name: "Create a new group" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "How do you want to start?" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("radio", { name: "Step by step" }));
    expect(screen.getByText("Step 1 of 8")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /^A community of interest/ }));
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    fireEvent.change(screen.getByRole("textbox", { name: /^Group name/ }), { target: { value: "Harley fans" } });
    fireEvent.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByRole("heading", { name: "Who should be able to find and read the group?" })).toBeInTheDocument();
    expect(screen.getAllByRole("status").find((el) => /Set up as suggested:/.test(el.textContent ?? ""))).toHaveTextContent(
      "Set up as suggested: Public, no approval",
    );

    fireEvent.click(screen.getByRole("radio", { name: "Quick setup" }));
    expect(screen.getByRole("group", { name: "Visibility" })).toBeInTheDocument();
    expect(screen.getByRole("checkbox", { name: "Group chat" })).toBeChecked();
    fireEvent.click(screen.getByRole("button", { name: "Add rule" }));
    expect(screen.getByRole("textbox", { name: "Rule 1" })).toHaveAttribute("placeholder", "Rule 1");
    expect(screen.getByRole("button", { name: "Create group" })).toBeInTheDocument();
  });
});

import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { GroupRulesEditor } from "../GroupRulesEditor";
import type { Group } from "@theta/api-client";

/**
 * The admin's rule editor (OSO-648). The LIST comes through `useGroupRules`
 * (stubbed with a settable array); what these tests pin is that each button
 * translates into the right API call — add appends, the arrows send a
 * `position`, Gem sends the edited text, and Slet asks first.
 */
const rulesMock = vi.hoisted(() => ({
  data: [] as { id: number; position: number; title: string; body: string | null }[],
}));
vi.mock("@/lib/hooks/useGroupRules", () => ({
  useGroupRules: () => ({ data: rulesMock.data, isLoading: false }),
  invalidateGroupRules: vi.fn(),
}));

const api = vi.hoisted(() => ({
  createGroupRule: vi.fn().mockResolvedValue({}),
  updateGroupRule: vi.fn().mockResolvedValue({}),
  deleteGroupRule: vi.fn().mockResolvedValue(undefined),
}));
vi.mock("@/lib/api/groupRules", () => ({
  MAX_GROUP_RULES: 15,
  createGroupRule: api.createGroupRule,
  updateGroupRule: api.updateGroupRule,
  deleteGroupRule: api.deleteGroupRule,
}));

const group = { id: 1, slug: "testgruppe" } as unknown as Group;

function renderEditor() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <QueryClientProvider client={client}>{children}</QueryClientProvider>
  );
  return render(<GroupRulesEditor group={group} />, { wrapper });
}

afterEach(() => {
  rulesMock.data = [];
  vi.clearAllMocks();
});

describe("GroupRulesEditor", () => {
  it("renders the numbered list and the counter", () => {
    rulesMock.data = [
      { id: 11, position: 1, title: "Vær venlig", body: null },
      { id: 12, position: 2, title: "Ingen reklamer", body: "Heller ikke i kommentarer." },
    ];
    renderEditor();
    expect(screen.getByText("2/15")).toBeDefined();
    expect(screen.getByText("1. Vær venlig")).toBeDefined();
    expect(screen.getByText("2. Ingen reklamer")).toBeDefined();
    expect(screen.getByText("Heller ikke i kommentarer.")).toBeDefined();
  });

  it("adds a rule with the typed title and no body when the field is empty", async () => {
    renderEditor();
    fireEvent.click(screen.getByText("+ Tilføj regel"));
    fireEvent.change(screen.getByLabelText("Titel på ny regel"), {
      target: { value: "  Hold god tone  " },
    });
    fireEvent.click(screen.getByText("Tilføj"));
    await waitFor(() =>
      expect(api.createGroupRule).toHaveBeenCalledWith("testgruppe", {
        title: "Hold god tone",
        body: null,
      }),
    );
  });

  it("moves a rule with a position PATCH, and pins the ends", async () => {
    rulesMock.data = [
      { id: 11, position: 1, title: "A", body: null },
      { id: 12, position: 2, title: "B", body: null },
    ];
    renderEditor();
    // The first rule cannot move up, the last cannot move down.
    expect((screen.getByLabelText("Flyt regel 1 op") as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByLabelText("Flyt regel 2 ned") as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByLabelText("Flyt regel 2 op"));
    await waitFor(() =>
      expect(api.updateGroupRule).toHaveBeenCalledWith("testgruppe", 12, { position: 1 }),
    );
  });

  it("edits title and body in place", async () => {
    rulesMock.data = [{ id: 11, position: 1, title: "A", body: null }];
    renderEditor();
    fireEvent.click(screen.getByText("Redigér"));
    fireEvent.change(screen.getByLabelText("Titel på regel 1"), {
      target: { value: "A, men venligere" },
    });
    fireEvent.change(screen.getByLabelText("Uddybning af regel 1"), {
      target: { value: "Uddybet." },
    });
    fireEvent.click(screen.getByText("Gem"));
    await waitFor(() =>
      expect(api.updateGroupRule).toHaveBeenCalledWith("testgruppe", 11, {
        title: "A, men venligere",
        body: "Uddybet.",
      }),
    );
  });

  it("deletes only after the confirm dialog", async () => {
    rulesMock.data = [{ id: 11, position: 1, title: "A", body: null }];
    renderEditor();
    fireEvent.click(screen.getAllByText("Slet")[0]!);
    expect(api.deleteGroupRule).not.toHaveBeenCalled();
    expect(screen.getByText("Slet regel?")).toBeDefined();
    // The dialog's confirm button renders after the list row's "Slet".
    fireEvent.click(screen.getAllByText("Slet").at(-1)!);
    await waitFor(() =>
      expect(api.deleteGroupRule).toHaveBeenCalledWith("testgruppe", 11),
    );
  });

  it("greys out Tilføj at the cap", () => {
    rulesMock.data = Array.from({ length: 15 }, (_, i) => ({
      id: i + 1,
      position: i + 1,
      title: `Regel ${i + 1}`,
      body: null,
    }));
    renderEditor();
    expect((screen.getByText("+ Tilføj regel") as HTMLButtonElement).disabled).toBe(true);
  });
});

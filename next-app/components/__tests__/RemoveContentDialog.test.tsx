import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { RemoveContentDialog } from "../RemoveContentDialog";
import type { GroupRule } from "@/lib/api/groupRules";

/**
 * The ⋮-menu's own "er du sikker?" (OSO-663). What matters here is the
 * moderation split: an author deleting their own gets the plain confirm,
 * a moderator removing somebody else's is told the author will hear about
 * it and offered the rule picker.
 */

const RULES = [
  { id: 7, position: 1, title: "Vær venlig" },
  { id: 9, position: 2, title: "Ingen reklamer" },
] as unknown as GroupRule[];

function renderDialog(overrides: Partial<Parameters<typeof RemoveContentDialog>[0]> = {}) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  const setRuleId = vi.fn();
  render(
    <RemoveContentDialog
      action="delete"
      kind="comment"
      moderating={false}
      rules={[]}
      ruleId={null}
      setRuleId={setRuleId}
      pending={false}
      error={null}
      onConfirm={onConfirm}
      onCancel={onCancel}
      {...overrides}
    />,
  );
  return { onConfirm, onCancel, setRuleId };
}

describe("RemoveContentDialog", () => {
  it("renders nothing without an action", () => {
    renderDialog({ action: null });
    expect(screen.queryByText("Slet kommentar?")).toBeNull();
  });

  it("asks plainly for an author's own delete — no notice, no rule picker", () => {
    const { onConfirm } = renderDialog();

    expect(screen.getByText("Slet kommentar?")).toBeInTheDocument();
    expect(
      screen.getByText("Er du sikker på, at du vil slette denne kommentar?"),
    ).toBeInTheDocument();
    expect(screen.queryByText(/Forfatteren får besked/)).toBeNull();
    expect(screen.queryByLabelText("Hvilken regel er brudt?")).toBeNull();

    fireEvent.click(screen.getByText("Slet"));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it("tells a moderator the author will be notified, and takes a rule citation", () => {
    const { setRuleId } = renderDialog({
      action: "hide",
      kind: "post",
      moderating: true,
      rules: RULES,
    });

    expect(screen.getByText("Skjul opslag?")).toBeInTheDocument();
    expect(screen.getByText(/Forfatteren får besked/)).toBeInTheDocument();

    const select = screen.getByLabelText("Hvilken regel er brudt?");
    fireEvent.change(select, { target: { value: "9" } });
    expect(setRuleId).toHaveBeenCalledWith(9);
  });

  it("keeps the notice but drops the picker when the group has no rules", () => {
    renderDialog({ moderating: true, rules: [] });

    expect(screen.getByText(/Forfatteren får besked/)).toBeInTheDocument();
    expect(screen.queryByText(/Du kan henvise til den regel/)).toBeNull();
    expect(screen.queryByLabelText("Hvilken regel er brudt?")).toBeNull();
  });

  /**
   * The rules are fetched when the dialog opens, so "not loaded yet" and
   * "this group wrote none" arrive as the same empty list — and the second
   * renders nothing at all. Saying so keeps a moderator on a slow connection
   * from confirming without ever seeing that a citation was on offer.
   */
  it("says the rules are on their way rather than looking like a group with none", async () => {
    renderDialog({ moderating: true, rules: [], rulesLoading: true });

    expect(screen.getByText(/Du kan henvise til den regel/)).toBeInTheDocument();
    expect(await screen.findByText("Henter gruppens regler…", {}, { timeout: 2000 })).toBeInTheDocument();
  });

  it("shows the error in the dialog", () => {
    renderDialog({ error: "Kommentaren kunne ikke slettes. Prøv igen." });
    expect(
      screen.getByText("Kommentaren kunne ikke slettes. Prøv igen."),
    ).toBeInTheDocument();
  });
});

describe("RemoveContentDialog in English", () => {
  it("asks a moderator in English, with the notice and the rule picker", async () => {
    const { LocaleProvider } = await import("@/lib/i18n/client");
    render(
      <LocaleProvider locale="en" enabled>
        <RemoveContentDialog
          action="hide"
          kind="post"
          moderating
          rules={RULES}
          ruleId={null}
          setRuleId={() => {}}
          pending={false}
          error={null}
          onConfirm={() => {}}
          onCancel={() => {}}
        />
      </LocaleProvider>,
    );
    expect(screen.getByText("Hide post?")).toBeDefined();
    expect(
      screen.getByText("The author will be told about the decision. You can cite the rule that was broken."),
    ).toBeDefined();
    expect(screen.getByRole("button", { name: "Hide" })).toBeDefined();
    expect(screen.getByRole("button", { name: "Close" })).toBeDefined();
  });
});

import { describe, it, expect, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { HiddenChip } from "../HiddenChip";
import { useDoubleTap } from "@/lib/hooks/useDoubleTap";

/** A hidden row as the feed draws it: dimmed, and a double-tap opens its reaction bar. */
function HiddenRow({ react }: { react: () => void }) {
  const d = useDoubleTap(true, react);
  return (
    <div data-testid="row" className="opacity-60" {...d.bind}>
      <HiddenChip />
    </div>
  );
}

function touch(el: Element) {
  fireEvent.pointerDown(el, { pointerType: "touch", clientX: 10, clientY: 10 });
  fireEvent.click(el);
}

describe("HiddenChip (OSO-1389)", () => {
  it("says, when pressed, why the row is hidden and who can see it", () => {
    render(<HiddenChip />);
    expect(screen.queryByRole("dialog")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Skjult" }));

    const dialog = screen.getByRole("dialog", { name: "Hvorfor er det skjult?" });
    expect(dialog).toHaveTextContent("Kun forfatteren og gruppens admins og moderatorer kan se det.");
    expect(dialog).toHaveTextContent(/gruppen godkender medlemmernes opslag og kommentarer/);
    expect(dialog).toHaveTextContent(/en admin eller moderator skjult det/);
  });

  it("closes again", () => {
    render(<HiddenChip />);
    fireEvent.click(screen.getByRole("button", { name: "Skjult" }));
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("draws the dialog outside the dimmed row it was opened from", () => {
    render(<HiddenRow react={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Skjult" }));
    expect(screen.getByTestId("row")).not.toContainElement(screen.getByRole("dialog"));
  });

  it("never opens the row's reaction bar from a double-tap in the dialog", () => {
    const react = vi.fn();
    render(<HiddenRow react={react} />);
    fireEvent.click(screen.getByRole("button", { name: "Skjult" }));
    const text = screen.getByText(/Kun forfatteren/);
    touch(text);
    touch(text);
    expect(react).not.toHaveBeenCalled();
  });
});

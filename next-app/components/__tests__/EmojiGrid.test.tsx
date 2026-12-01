import { describe, it, expect, vi } from "vitest";
import { act, render, screen, waitFor, fireEvent } from "@testing-library/react";
import { useRef } from "react";
import { EmojiGrid, EmojiNameBar, emojiSearchKeys } from "../EmojiGrid";
import { EMOJI_CATEGORY_KEYS } from "@/lib/emoji/categories";

/**
 * ONE CATEGORY AT A TIME (and why there are tabs at all).
 *
 * The standard set went from a hand-written 390 to the whole of Unicode. Kept
 * in one scroll that is 1,914 buttons in a popover 240px wide — slow to paint
 * and, for anything past the smileys, never actually reached. So the grid
 * browses one category and searches all nine, and these tests hold that line:
 * the tab strip has to be the only way to a flag, and search has to ignore it.
 */
const noop = () => {};

function renderGrid(search = "") {
  return render(
    <EmojiGrid customEmojis={[]} search={search} onSelectStandard={noop} onSelectCustom={noop} />
  );
}

describe("EmojiGrid", () => {
  // Thea, 2026-11-22: what you reacted with is marked in the whole library.
  it("marks the reader's reactions wherever they show, in a category and in a search", async () => {
    const { rerender } = render(
      <EmojiGrid customEmojis={[]} search="" selected={new Set(["😄"])} onSelectStandard={noop} onSelectCustom={noop} />
    );
    const mine = (await screen.findByLabelText("😄")).closest("button")!;
    expect(mine).toHaveAttribute("aria-pressed", "true");
    expect(screen.getByLabelText("😀").closest("button")).toHaveAttribute("aria-pressed", "false");

    rerender(<EmojiGrid customEmojis={[]} search="smile" selected={new Set(["😄"])} onSelectStandard={noop} onSelectCustom={noop} />);
    expect((await screen.findByLabelText("😄")).closest("button")).toHaveAttribute("aria-pressed", "true");
  });

  it("says nothing about pressed while composing text", async () => {
    renderGrid();
    expect((await screen.findByLabelText("😄")).closest("button")).not.toHaveAttribute("aria-pressed");
  });

  it("shows the smileys first and no other category's emoji", async () => {
    renderGrid();
    await waitFor(() => expect(screen.getByLabelText("😄")).toBeInTheDocument());
    expect(screen.queryByLabelText("🇩🇰")).toBeNull();
    expect(screen.queryByLabelText("🍕")).toBeNull();
  });

  it("reaches the flags — all 200-odd of them — through the tab strip", async () => {
    renderGrid();
    await waitFor(() => expect(screen.getByLabelText("😄")).toBeInTheDocument());

    fireEvent.click(screen.getByRole("tab", { name: "Flag" }));

    expect(await screen.findByLabelText("🇩🇰")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Flag" })).toHaveAttribute("aria-selected", "true");
    // Only the chosen tab says so: the rest say "false", not nothing.
    const others = screen.getAllByRole("tab").filter((t) => t.getAttribute("aria-selected") !== "true");
    expect(others).toHaveLength(EMOJI_CATEGORY_KEYS.length - 1);
    for (const tab of others) expect(tab).toHaveAttribute("aria-selected", "false");
    // The category it came from is gone, not merely scrolled past.
    expect(screen.queryByLabelText("😄")).toBeNull();
  });

  /**
   * OSO-1526: the tabs were nine small coloured emoji (😄👋🌱…) and read as
   * emoji to send. They are the app's one-colour icons now, named by label.
   */
  it("draws the category tabs as icons, not as emoji to send", () => {
    renderGrid();
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(EMOJI_CATEGORY_KEYS.length);
    for (const tab of tabs) {
      expect(tab.querySelector("svg path")).not.toBeNull();
      expect(tab.textContent).not.toMatch(/\p{Extended_Pictographic}/u);
    }
    expect(screen.getByRole("tab", { name: "Smileys" })).toBeInTheDocument();
  });

  /**
   * `role="tab"` promises the arrow keys work and that Tab leaves the strip.
   * Nine buttons carrying the role without the behaviour announce "tab 1 of 9"
   * and then ignore the key they just advertised.
   */
  it("moves between categories with the arrow keys, from one tab stop", async () => {
    renderGrid();
    await waitFor(() => expect(screen.getByLabelText("😄")).toBeInTheDocument());

    const tabs = screen.getAllByRole("tab");
    expect(tabs.filter((t) => t.getAttribute("tabindex") === "0")).toHaveLength(1);

    fireEvent.keyDown(tabs[0]!, { key: "ArrowRight" });
    expect(await screen.findByLabelText("👋")).toBeInTheDocument();
    expect(screen.getByRole("tab", { name: "Mennesker" })).toHaveAttribute("tabindex", "0");

    fireEvent.keyDown(tabs[0]!, { key: "End" });
    expect(await screen.findByLabelText("🇩🇰")).toBeInTheDocument();
  });

  /**
   * OSO-754: the click reset the scroll and the keys did not, so an arrow key
   * from the bottom of Mennesker landed partway down the next category.
   */
  it("scrolls back to the top when the arrow keys change category", async () => {
    render(
      <div style={{ overflowY: "auto" }} data-testid="box">
        <EmojiGrid customEmojis={[]} search="" onSelectStandard={noop} onSelectCustom={noop} />
      </div>
    );
    await waitFor(() => expect(screen.getByLabelText("😄")).toBeInTheDocument());
    const box = screen.getByTestId("box");
    Object.defineProperty(box, "scrollHeight", { value: 1000 });
    Object.defineProperty(box, "clientHeight", { value: 200 });
    box.scrollTo = vi.fn();

    fireEvent.keyDown(screen.getAllByRole("tab")[0]!, { key: "ArrowRight" });
    expect(box.scrollTo).toHaveBeenCalledWith({ top: 0 });
  });

  /**
   * The point of the tabs is browsing, not filtering: someone who types
   * "pizza" while looking at smileys still wants the pizza.
   */
  it("searches every category, whichever tab is open", async () => {
    renderGrid("pizza");
    expect(await screen.findByLabelText("🍕")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).toBeNull();
  });

  it("says so when nothing matches", async () => {
    renderGrid("der-er-ingen-emoji-der-hedder-dette");
    await waitFor(() => expect(screen.getByText("Ingen resultater")).toBeInTheDocument());
  });

  /**
   * OSO-880: a search typed on the keyboard had to be finished with the mouse.
   * The box and the grid are rendered apart, as the pickers do.
   */
  describe("picking from the keyboard", () => {
    function renderPicker(search: string, onSelectStandard = vi.fn()) {
      render(
        <div>
          <input aria-label="Søg" defaultValue={search} {...emojiSearchKeys} />
          <div>
            <EmojiGrid customEmojis={[]} search={search} onSelectStandard={onSelectStandard} onSelectCustom={noop} />
          </div>
        </div>
      );
      return onSelectStandard;
    }

    it("picks the first result on Enter in the search box", async () => {
      const onSelect = renderPicker("pizza");
      await screen.findByLabelText("🍕");

      fireEvent.keyDown(screen.getByLabelText("Søg"), { key: "Enter" });

      expect(onSelect).toHaveBeenCalledTimes(1);
      expect(onSelect.mock.calls[0]![0].char).toBe("🍕");
    });

    it("picks nothing on Enter in an empty box", async () => {
      const onSelect = renderPicker("");
      await waitFor(() => expect(screen.getByLabelText("😄")).toBeInTheDocument());

      fireEvent.keyDown(screen.getByLabelText("Søg"), { key: "Enter" });

      expect(onSelect).not.toHaveBeenCalled();
    });

    it("walks the results with the arrows, and back up into the box", async () => {
      renderPicker("face");
      const results = () => [...document.querySelectorAll<HTMLElement>("[data-emoji]")];
      await waitFor(() => expect(results().length).toBeGreaterThan(9));
      const [first, second, , , , , , , , tenth] = results();
      const box = screen.getByLabelText("Søg");

      fireEvent.keyDown(box, { key: "ArrowDown" });
      expect(first).toHaveFocus();
      fireEvent.keyDown(first!, { key: "ArrowRight" });
      expect(second).toHaveFocus();
      // A row is eight: every picker draws eight across (OSO-1526).
      fireEvent.keyDown(second!, { key: "ArrowDown" });
      expect(tenth).toHaveFocus();
      fireEvent.keyDown(tenth!, { key: "ArrowUp" });
      fireEvent.keyDown(second!, { key: "ArrowUp" });
      expect(box).toHaveFocus();
    });
  });
});

/**
 * THE NAME BAR (WCAG 1.4.13): the emoji pointed at is named in a line at the
 * foot of the picker, which covers nothing, instead of a label over the grid.
 */
describe("EmojiNameBar", () => {
  function Picker() {
    const box = useRef<HTMLDivElement>(null);
    return (
      <div ref={box}>
        <EmojiGrid
          customEmojis={[{ id: 1, shortcode: "kittencat", url: "/k.png", groupName: "Theas Testgruppe" } as never]}
          search=""
          onSelectStandard={noop}
          onSelectCustom={noop}
        />
        <EmojiNameBar within={box} />
      </div>
    );
  }
  const bar = () => screen.getByTestId("emoji-name-bar");

  it("names a standard emoji and its category on hover, and lets go when the pointer leaves", async () => {
    const { container } = render(<Picker />);
    expect(bar()).toBeEmptyDOMElement();
    fireEvent.pointerOver(await screen.findByLabelText("😀"));
    await waitFor(() => expect(bar()).toHaveTextContent(":grinning:"));
    expect(bar()).toHaveTextContent("Smileys");

    fireEvent.pointerLeave(container.firstElementChild!);
    expect(bar()).toBeEmptyDOMElement();
  });

  it("names a group's emoji with its group", async () => {
    render(<Picker />);
    fireEvent.pointerOver(await screen.findByAltText(":kittencat:"));
    expect(bar()).toHaveTextContent(":kittencat:");
    expect(bar()).toHaveTextContent("Theas Testgruppe");
  });

  it("names the emoji the keyboard is on", async () => {
    render(<Picker />);
    const button = (await screen.findByLabelText("😀")).closest("button")!;
    // A key first: after an earlier test's clicks, a bare focus() is a mouse's.
    fireEvent.keyDown(document.body, { key: "Tab" });
    act(() => button.focus());
    await waitFor(() => expect(bar()).toHaveTextContent(":grinning:"));
  });

  it("is not moved by a touch", async () => {
    render(<Picker />);
    fireEvent.pointerOver(await screen.findByLabelText("😀"), { pointerType: "touch" });
    expect(bar()).toBeEmptyDOMElement();
  });
});

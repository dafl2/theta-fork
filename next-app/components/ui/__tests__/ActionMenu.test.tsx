import { describe, it, expect, vi, afterEach } from "vitest";
import { PHONE } from "@/lib/hooks/useIsDesktop";
import { act, render, screen, fireEvent, within } from "@testing-library/react";
import { useState } from "react";
import { ActionMenu, ActionMenuItem, ActionMenuNote } from "../ActionMenu";
import { DrawerHost } from "../Drawer";
import { resetDrawer } from "@/lib/drawer";

/**
 * The behaviours the five hand-rolled copies each had to get right on their
 * own (OSO-614). Deliberately no assertions on class strings: those would
 * restate the component rather than pin what it does, and the paddings are
 * exactly what drifted between the copies in the first place.
 *
 * THE ROWS ARE `menuitem`s NOW, not bare buttons (OSO-641), so the queries
 * below name that role. Nothing else about these seven cases changed — what
 * each one asserts is what it always asserted; only the word for a row moved.
 * The keyboard model the role now promises is pinned separately, below.
 */
describe("ActionMenu", () => {
  it("names its trigger and hides the panel until it is opened", () => {
    render(
      <ActionMenu label="Handlinger for dette opslag">
        <ActionMenuItem onSelect={() => {}}>Redigér</ActionMenuItem>
      </ActionMenu>,
    );

    const trigger = screen.getByRole("button", {
      name: "Handlinger for dette opslag",
    });
    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByTestId("action-menu-panel")).toBeNull();

    fireEvent.click(trigger);

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByRole("menuitem", { name: "Redigér" })).toBeVisible();
  });

  it("runs the action and closes on select", () => {
    const onSelect = vi.fn();
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuItem onSelect={onSelect}>Slet</ActionMenuItem>
      </ActionMenu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Slet" }));

    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByTestId("action-menu-panel")).toBeNull();
  });

  /**
   * The copy-link row depends on this: its handler closes the menu only when
   * the copy SUCCEEDED, because on failure the row itself becomes the error
   * message. Auto-closing would take that message away before it was read.
   */
  it("stays open for a `keepOpen` row", () => {
    const onSelect = vi.fn();
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuItem onSelect={onSelect} keepOpen>
          Gå til opslag
        </ActionMenuItem>
      </ActionMenu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Gå til opslag" }));

    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.getByTestId("action-menu-panel")).toBeInTheDocument();
  });

  it("closes on a click outside itself", () => {
    render(
      <div>
        <ActionMenu label="Handlinger">
          <ActionMenuItem onSelect={() => {}}>Redigér</ActionMenuItem>
        </ActionMenu>
        <button type="button">Udenfor</button>
      </div>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));
    expect(screen.getByTestId("action-menu-panel")).toBeInTheDocument();

    fireEvent.mouseDown(screen.getByRole("button", { name: "Udenfor" }));
    expect(screen.queryByTestId("action-menu-panel")).toBeNull();
  });

  /**
   * `CommentItem` needs this: the trigger is normally revealed on hover, and
   * stays revealed for as long as the menu is open — so the row outside the
   * menu has to be able to read the open state.
   */
  it("reports open state to a controlling parent", () => {
    function Host() {
      const [open, setOpen] = useState(false);
      return (
        <>
          <span>{open ? "åben" : "lukket"}</span>
          <ActionMenu label="Handlinger" open={open} onOpenChange={setOpen}>
            <ActionMenuItem onSelect={() => {}}>Redigér</ActionMenuItem>
          </ActionMenu>
        </>
      );
    }
    render(<Host />);

    expect(screen.getByText("lukket")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));
    expect(screen.getByText("åben")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("menuitem", { name: "Redigér" }));
    expect(screen.getByText("lukket")).toBeInTheDocument();
  });

  it("draws a note as a statement, not as something to click", () => {
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuNote>Anmeldt ✓</ActionMenuNote>
      </ActionMenu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));

    // A DISABLED ROW, NOT AN ABSENT ONE. It has to stay audible: now that the
    // panel is a real `menu`, a screen reader walks `menuitem`s only, so
    // `role="none"` would silently drop the receipt that says the report is
    // already filed.
    expect(screen.getByText("Anmeldt ✓")).toBeVisible();
    expect(screen.getByRole("menuitem", { name: /Anmeldt/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(screen.queryByRole("button", { name: /Anmeldt/ })).toBeNull();
  });

  it("disables a row that is not available yet", () => {
    const onSelect = vi.fn();
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuItem onSelect={onSelect} disabled>
          Redigér
        </ActionMenuItem>
      </ActionMenu>,
    );

    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Redigér" }));

    expect(onSelect).not.toHaveBeenCalled();
    expect(screen.getByTestId("action-menu-panel")).toBeInTheDocument();
  });
});

/**
 * THE CONTRACT `role="menu"` PROMISES — OSO-641, the decision OSO-614 deferred.
 *
 * What actually shipped before, measured on a post in the feed: `Enter` set
 * `aria-expanded="true"` and did not move focus; `ArrowDown` and `ArrowUp` did
 * nothing at all, focus stayed on the trigger both times; `Escape` from the
 * TRIGGER closed the menu, but `Escape` from inside a row did nothing —
 * `aria-expanded` stayed `"true"` and focus did not move. The menu could still
 * be operated, because the rows were real buttons in DOM order and Tab reached
 * them; it just could not be operated the way a menu says it can be.
 */
describe("ActionMenu keyboard model", () => {
  function menu(rows = ["Redigér", "Kopiér", "Slet"]) {
    render(
      <ActionMenu label="Handlinger">
        {rows.map((r) => (
          <ActionMenuItem key={r} onSelect={() => {}}>
            {r}
          </ActionMenuItem>
        ))}
      </ActionMenu>,
    );
    return screen.getByRole("button", { name: "Handlinger" });
  }
  const row = (name: string) => screen.getByRole("menuitem", { name });

  it("declares the panel it opens", () => {
    const trigger = menu();
    expect(trigger).toHaveAttribute("aria-haspopup", "menu");

    fireEvent.click(trigger);

    const panel = screen.getByRole("menu");
    expect(trigger.getAttribute("aria-controls")).toBe(panel.id);
    expect(panel.getAttribute("aria-labelledby")).toBe(trigger.id);
  });

  it("moves focus into the first row when it opens", () => {
    const trigger = menu();
    fireEvent.click(trigger);

    expect(document.activeElement).toBe(row("Redigér"));
  });

  it("walks the rows with the arrow keys, and wraps", () => {
    const trigger = menu();
    fireEvent.click(trigger);

    fireEvent.keyDown(row("Redigér"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("Kopiér"));

    fireEvent.keyDown(row("Kopiér"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("Slet"));

    // Off the end, back to the top.
    fireEvent.keyDown(row("Slet"), { key: "ArrowDown" });
    expect(document.activeElement).toBe(row("Redigér"));

    fireEvent.keyDown(row("Redigér"), { key: "ArrowUp" });
    expect(document.activeElement).toBe(row("Slet"));
  });

  it("jumps to the ends with Home and End", () => {
    const trigger = menu();
    fireEvent.click(trigger);

    fireEvent.keyDown(row("Redigér"), { key: "End" });
    expect(document.activeElement).toBe(row("Slet"));

    fireEvent.keyDown(row("Slet"), { key: "Home" });
    expect(document.activeElement).toBe(row("Redigér"));
  });

  it("opens on ArrowDown from the closed trigger", () => {
    const trigger = menu();
    trigger.focus();

    fireEvent.keyDown(trigger, { key: "ArrowDown" });

    expect(trigger).toHaveAttribute("aria-expanded", "true");
    expect(document.activeElement).toBe(row("Redigér"));
  });

  /** The half that did nothing before: Escape from INSIDE a row. */
  it("closes on Escape from a row and hands focus back to the trigger", () => {
    const trigger = menu();
    fireEvent.click(trigger);

    fireEvent.keyDown(row("Kopiér"), { key: "Escape" });

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(document.activeElement).toBe(trigger);
  });

  /**
   * The key is marked spent so ONE Escape cannot also close the lightbox or
   * dialog this ⋮ is drawn inside — the invariant every layer in
   * `useEscapeLayer` holds — `useDismissable` answers it in the capture phase.
   */
  it("spends the Escape it answers", () => {
    const trigger = menu();
    fireEvent.click(trigger);

    // `fireEvent` returns `dispatchEvent`'s result: false when the handler
    // called `preventDefault`. A hand-built `new KeyboardEvent` dispatched
    // directly would work too, but it takes React's state update outside
    // `act()` — the assertion would still pass, over a warning.
    const notPrevented = fireEvent.keyDown(row("Kopiér"), { key: "Escape" });

    expect(notPrevented).toBe(false);
  });

  it("skips a disabled row rather than parking focus on it", () => {
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuItem onSelect={() => {}}>Redigér</ActionMenuItem>
        <ActionMenuItem onSelect={() => {}} disabled>
          Slet
        </ActionMenuItem>
        <ActionMenuItem onSelect={() => {}}>Anmeld</ActionMenuItem>
      </ActionMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));

    fireEvent.keyDown(row("Redigér"), { key: "ArrowDown" });

    expect(document.activeElement).toBe(row("Anmeld"));
  });

  /**
   * Tab consumes itself rather than continuing, because the row holding focus
   * is about to unmount — "continue to the next control" would strand the
   * caret on `document.body`. One extra Tab is the better failure.
   */
  it("closes on Tab and keeps focus rather than dropping it", () => {
    const trigger = menu();
    fireEvent.click(trigger);

    fireEvent.keyDown(row("Redigér"), { key: "Tab" });

    expect(trigger).toHaveAttribute("aria-expanded", "false");
    expect(document.activeElement).toBe(trigger);
  });
});

/**
 * WHAT THE FIRST REVIEW OF THIS CHANGE FOUND: the keyboard model stopping
 * short of finishing what it started.
 */
describe("ActionMenu keyboard model — edges", () => {
  it("hands focus back to the trigger when a row is chosen", () => {
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuItem onSelect={() => {}}>Skjul</ActionMenuItem>
      </ActionMenu>,
    );
    const trigger = screen.getByRole("button", { name: "Handlinger" });
    fireEvent.click(trigger);

    fireEvent.click(screen.getByRole("menuitem", { name: "Skjul" }));

    // Not `document.body`: the row unmounts, and the next Tab has to continue
    // from the menu rather than from the top of the page.
    expect(document.activeElement).toBe(trigger);
  });

  it("keeps focus where it is for a `keepOpen` row", () => {
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuItem onSelect={() => {}} keepOpen>
          Gå til opslag
        </ActionMenuItem>
      </ActionMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));
    const row = screen.getByRole("menuitem", { name: "Gå til opslag" });

    fireEvent.click(row);

    expect(document.activeElement).toBe(row);
  });

  /**
   * OSO-688. The panel is `absolute top-8`, so on the last row of a list it
   * opens below the fold — and because absolutely positioned content does not
   * lengthen the page, there is nothing left to scroll to and its bottom rows
   * cannot be reached at all. It picks the other side instead.
   *
   * THE ONE PLACE THIS FILE ASSERTS A CLASS, because the choice has no other
   * observable in jsdom: there is no layout, so the panel's position is
   * exactly the class it was given.
   */
  /**
   * The panel's HEIGHT and the trigger's position, which is what the component
   * measures — never the panel's own top and bottom, so that re-running on an
   * already-flipped panel gives the same answer. jsdom's window is 768 high.
   */
  function withRects(panelHeight: number, trigger: Partial<DOMRect>) {
    return vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        return (this.dataset.testid === "action-menu-panel"
          ? { height: panelHeight }
          : trigger) as DOMRect;
      });
  }

  const panelOf = () => screen.getByTestId("action-menu-panel").className;

  function openMenu() {
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuItem onSelect={() => {}}>Slet</ActionMenuItem>
      </ActionMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));
  }

  it("opens above the trigger when below would fall off the bottom", () => {
    // 190 high, with 68px under the trigger and 690 over it.
    const rect = withRects(190, { top: 690, bottom: 700 });
    openMenu();
    expect(panelOf()).toContain("bottom-full");
    rect.mockRestore();
  });

  /** A menu that already fits stays where every caller expects it. */
  it("stays below the trigger when it fits", () => {
    const rect = withRects(190, { top: 190, bottom: 200 });
    openMenu();
    expect(panelOf()).not.toContain("bottom-full");
    rect.mockRestore();
  });

  /**
   * Flipping is only an improvement if there is room to flip INTO. On a
   * viewport too short either way it would trade the bottom rows for the top
   * ones, which is not a fix.
   */
  it("stays below when there is no room above either", () => {
    const rect = withRects(700, { top: 90, bottom: 100 });
    openMenu();
    expect(panelOf()).not.toContain("bottom-full");
    rect.mockRestore();
  });

  it("skips the note when arrowing, but still exposes it", () => {
    render(
      <ActionMenu label="Handlinger">
        <ActionMenuItem onSelect={() => {}}>Redigér</ActionMenuItem>
        <ActionMenuNote>Anmeldt ✓</ActionMenuNote>
        <ActionMenuItem onSelect={() => {}}>Slet</ActionMenuItem>
      </ActionMenu>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));

    fireEvent.keyDown(screen.getByRole("menuitem", { name: "Redigér" }), { key: "ArrowDown" });

    expect(document.activeElement).toBe(screen.getByRole("menuitem", { name: "Slet" }));
    expect(screen.getByRole("menuitem", { name: /Anmeldt/ })).toBeVisible();
  });
});

/**
 * STAYING INSIDE WHATEVER WOULD CUT IT OFF — OSO-724.
 *
 * The panel is `absolute`, so an `overflow: hidden` ancestor clips it with no
 * scrollbar and nothing to scroll: the group's document card is one, is about
 * as tall as the panel, and ate the first row of the ⋮ on its last file. The
 * horizontal case had never been handled at all.
 *
 * These assert the PROPERTY — the panel's box is inside the clip box — and not
 * the pixel offset that happened to achieve it, so they keep meaning the same
 * thing if the margins or the anchoring classes change.
 */
describe("ActionMenu placement inside a clipping ancestor", () => {
  interface Frame {
    top: number;
    left: number;
    width: number;
    height: number;
  }

  const boxOf = (f: Frame) =>
    ({
      top: f.top,
      left: f.left,
      width: f.width,
      height: f.height,
      right: f.left + f.width,
      bottom: f.top + f.height,
    }) as DOMRect;

  /**
   * jsdom lays nothing out, so every box in play is stated here: the card that
   * clips, the trigger, and where the panel WOULD sit if nothing moved it.
   */
  function withLayout(l: { card?: Frame; trigger: Frame; panel: Frame }) {
    return vi
      .spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this.dataset.testid === "action-menu-panel") return boxOf(l.panel);
        if (this.getAttribute("aria-haspopup") === "menu") return boxOf(l.trigger);
        if (this.dataset.card !== undefined && l.card) return boxOf(l.card);
        return boxOf({ top: 0, left: 0, width: 0, height: 0 });
      });
  }

  const CLIPS = { overflowX: "hidden", overflowY: "hidden" } as const;
  const SCROLLS = { overflowX: "auto", overflowY: "auto" } as const;

  /**
   * jsdom's window is 768px, which is taller than every box mocked here — so a
   * test that does not say otherwise cannot tell "the viewport was not
   * consulted" apart from "the viewport was roomy". These state it.
   */
  const REAL_HEIGHT = window.innerHeight;
  const windowHeight = (px: number) =>
    Object.defineProperty(window, "innerHeight", { value: px, configurable: true });
  afterEach(() => windowHeight(REAL_HEIGHT));

  /** The wrapper's own style is what decides whether it bounds the panel. */
  function open(style?: React.CSSProperties, panelClassName?: string) {
    render(
      <div data-card="1" style={style}>
        <ActionMenu label="Handlinger" panelClassName={panelClassName}>
          <ActionMenuItem onSelect={() => {}}>Link til dokument</ActionMenuItem>
          <ActionMenuItem onSelect={() => {}}>Slet</ActionMenuItem>
        </ActionMenu>
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));
  }

  /** Where the panel ended up, once the component's translation is applied. */
  function placed(panel: Frame): { top: number; bottom: number; left: number; right: number } {
    const transform = screen.getByTestId("action-menu-panel").style.transform;
    const m = /translate\((-?[\d.]+)px,\s*(-?[\d.]+)px\)/.exec(transform);
    const x = m ? Number(m[1]) : 0;
    const y = m ? Number(m[2]) : 0;
    return {
      top: panel.top + y,
      bottom: panel.top + y + panel.height,
      left: panel.left + x,
      right: panel.left + x + panel.width,
    };
  }

  it("keeps the whole panel inside a card that would clip its bottom", () => {
    const card = { top: 100, left: 0, width: 400, height: 200 };
    const panel = { top: 282, left: 250, width: 140, height: 180 };
    const rect = withLayout({
      card,
      trigger: { top: 250, left: 360, width: 30, height: 30 },
      panel,
    });

    // A window far too large to be what pulled the panel in: only the card can
    // have done it. (Folded in from a second test that asserted only this.)
    windowHeight(2000);
    open(CLIPS);
    const box = placed(panel);

    // BOTH edges, which is the difference between this test and one that only
    // pushed the panel up: `bottom <= card.bottom` alone is satisfied by a
    // panel shoved clean off the top of the card.
    expect(box.bottom).toBeLessThanOrEqual(card.top + card.height);
    expect(box.top).toBeGreaterThanOrEqual(card.top);
    rect.mockRestore();
  });

  it("keeps the whole panel inside the screen at a narrow right edge", () => {
    const panel = { top: 132, left: 920, width: 140, height: 80 };
    const rect = withLayout({
      trigger: { top: 100, left: 1000, width: 20, height: 30 },
      panel,
    });

    open();
    const box = placed(panel);

    expect(box.right).toBeLessThanOrEqual(window.innerWidth);
    expect(box.left).toBeGreaterThanOrEqual(0);
    rect.mockRestore();
  });

  /**
   * A box too short for the panel on either side cannot be satisfied. A menu
   * is read from its first row down, so the head is what survives — the same
   * call the horizontal clamp makes for the left edge.
   */
  it("keeps the FIRST rows when the card is shorter than the panel", () => {
    const card = { top: 100, left: 0, width: 400, height: 100 };
    const panel = { top: 182, left: 250, width: 140, height: 180 };
    const rect = withLayout({
      card,
      trigger: { top: 150, left: 360, width: 30, height: 30 },
      panel,
    });

    open(CLIPS);
    const box = placed(panel);

    expect(box.top).toBeGreaterThanOrEqual(card.top);
    rect.mockRestore();
  });

  /**
   * A SCROLLER IS NOT A CLIP BOX, and this is the test that says so.
   *
   * Overflowing a scroller is recoverable — the content extends `scrollHeight`
   * and something can scroll to it. `MessageBubble` depends on exactly that: it
   * lets the panel hang below the DM thread's `overflow-y-auto` scroller and
   * then scrolls the thread down to it (OSO-560). Pinning the panel inside the
   * visible band instead made that scroll a no-op and, in the chat dock, laid
   * the panel over the messages.
   */
  it("leaves a panel hanging out of a merely SCROLLING ancestor alone", () => {
    const panel = { top: 282, left: 250, width: 140, height: 180 };
    const rect = withLayout({
      card: { top: 100, left: 0, width: 400, height: 200 },
      trigger: { top: 250, left: 360, width: 30, height: 30 },
      panel,
    });

    // The panel hangs out of the WINDOW too, not just out of the scroller —
    // otherwise this passes on the window being roomy rather than on the rule.
    windowHeight(300);
    open(SCROLLS);

    expect(screen.getByTestId("action-menu-panel").style.transform).toBe("");
    rect.mockRestore();
  });

  /**
   * THE VIEWPORT DOES NOT BOUND THE PANEL VERTICALLY — only a clipper does.
   *
   * Hanging off the bottom of the window is what the side choice is for
   * (OSO-688), and where that cannot help, the overhang is usually still
   * recoverable by scrolling something. Pulling the panel up here is what
   * would lift it out from under `MessageBubble`'s scroll-to-panel (OSO-560),
   * whose scroller ends about where the window does.
   */
  it("does not pull a panel up out of the window when nothing clips", () => {
    const panel = { top: 282, left: 250, width: 140, height: 180 };
    const rect = withLayout({
      // Room neither below nor above, so the side choice cannot rescue it
      // either: whatever happens is the nudge's doing.
      trigger: { top: 250, left: 360, width: 30, height: 30 },
      panel,
    });

    windowHeight(300);
    open();
    const box = placed(panel);

    expect(box.top).toBe(panel.top);
    rect.mockRestore();
  });

  /**
   * `overflow` IS TWO PROPERTIES. A vertical scroller that does not wobble
   * sideways is written `overflow-x: hidden; overflow-y: auto`, and clamping
   * the panel's VERTICAL extent to such a box would be the OSO-560 regression
   * arriving through the other axis — the scrolling axis is the recoverable
   * one whichever axis it is.
   */
  it("clamps only the axis that actually clips", () => {
    const card = { top: 100, left: 0, width: 400, height: 200 };
    const panel = { top: 282, left: 280, width: 140, height: 180 };
    const rect = withLayout({
      card,
      trigger: { top: 250, left: 360, width: 30, height: 30 },
      panel,
    });

    open({ overflowX: "hidden", overflowY: "auto" });
    const box = placed(panel);

    // Held inside the box on the axis it clips...
    expect(box.right).toBeLessThanOrEqual(card.left + card.width);
    // ...and left hanging out of the one it merely scrolls.
    expect(box.top).toBe(panel.top);
    rect.mockRestore();
  });

  /**
   * A `position: fixed` ancestor stops the walk — overflow does not clip
   * across that boundary — but its OWN overflow still does. A bottom sheet or
   * a docked chat window with rounded corners is fixed AND clipping, and
   * breaking before reading it would reproduce OSO-724 inside every one.
   */
  it("still counts a fixed ancestor that clips on its own account", () => {
    const card = { top: 100, left: 0, width: 400, height: 200 };
    const panel = { top: 282, left: 250, width: 140, height: 180 };
    const rect = withLayout({
      card,
      trigger: { top: 250, left: 360, width: 30, height: 30 },
      panel,
    });

    open({ position: "fixed", ...CLIPS });
    const box = placed(panel);

    expect(box.bottom).toBeLessThanOrEqual(card.top + card.height);
    expect(box.top).toBeGreaterThanOrEqual(card.top);
    rect.mockRestore();
  });

  /**
   * THE FLIP CANNOT BE OVERRIDDEN BY A CALLER'S CLASSES.
   *
   * `cn` is `twMerge` and the last class in a group wins, so a
   * `panelClassName` carrying its own `top-*` — `GroupHeader`'s membership
   * pill passes `top-full`, because the size's `top-8` is measured for a ⋮ and
   * would put the panel over a 38px badge — used to beat the flip's
   * `top-auto`. The panel then had `top-full` AND `bottom-full`, which an
   * absolutely positioned box resolves by stretching from the trigger to the
   * top of its containing block: tall, empty, rows squashed into the corner.
   * Unreachable while the flip only fired at the window's edge; ordinary once
   * `clipBox` started firing it at a card's edge.
   */
  it("flips over a caller's own top offset rather than fighting it", () => {
    const rect = withLayout({
      card: { top: 100, left: 0, width: 400, height: 200 },
      // Room above the trigger inside the card, none below it.
      trigger: { top: 270, left: 360, width: 30, height: 30 },
      panel: { top: 302, left: 250, width: 140, height: 150 },
    });

    open(CLIPS, "top-full w-56 mt-1");
    const className = screen.getByTestId("action-menu-panel").className;

    expect(className).toContain("bottom-full");
    expect(className).not.toContain("top-full");
    rect.mockRestore();
  });

  /**
   * A CLIPPER ABOVE A SCROLLER DOES NOT BOUND THE PANEL — the DM thread, and
   * the reason excluding scrollers from `clips()` was not on its own enough.
   *
   * `/beskeder/[id]` is `MessengerLayout`'s `flex overflow-hidden` shell, sized
   * to the window, wrapped around `ConversationThread`'s `flex-1
   * overflow-y-auto`. The shell clips, so a rule that counted every clipping
   * ancestor hauled the panel back up to the shell's bottom edge — undoing the
   * scroll `MessageBubble` performs to reach it (OSO-560).
   *
   * (The styles are written as longhands because jsdom's `getComputedStyle`
   * does not expand the `overflow` shorthand the way a browser does. The
   * production class is `overflow-hidden`.)
   */
  it("ignores a clipper that a scroller sits below", () => {
    const shell = { top: 0, left: 0, width: 400, height: 300 };
    const panel = { top: 282, left: 250, width: 140, height: 180 };
    const rect = withLayout({
      card: shell,
      trigger: { top: 250, left: 250, width: 30, height: 30 },
      panel,
    });

    windowHeight(300);
    render(
      <div data-card="1" style={CLIPS}>
        <div style={{ overflowY: "auto" }}>
          <ActionMenu label="Handlinger">
            <ActionMenuItem onSelect={() => {}}>Slet</ActionMenuItem>
          </ActionMenu>
        </div>
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));

    expect(placed(panel).top).toBe(panel.top);
    rect.mockRestore();
  });

  /** ...but one BETWEEN the panel and that scroller still does. */
  it("still obeys a clipper nearer than the scroller", () => {
    const card = { top: 100, left: 0, width: 400, height: 200 };
    const panel = { top: 282, left: 250, width: 140, height: 180 };
    const rect = withLayout({
      card,
      trigger: { top: 250, left: 250, width: 30, height: 30 },
      panel,
    });

    render(
      <div style={{ overflowY: "auto" }}>
        <div data-card="1" style={CLIPS}>
          <ActionMenu label="Handlinger">
            <ActionMenuItem onSelect={() => {}}>Slet</ActionMenuItem>
          </ActionMenu>
        </div>
      </div>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Handlinger" }));

    expect(placed(panel).bottom).toBeLessThanOrEqual(card.top + card.height);
    rect.mockRestore();
  });

  /**
   * A `column-reverse` SCROLLER STARTS AT ITS BOTTOM, so that edge is the
   * unreachable one: nothing can scroll down to a panel hanging below it.
   * Channel mode's stream is one (newest post at the bottom, OSO-855), and
   * the newest post's "Slet" was cut off above the composer.
   */
  it("opens above when it would hang below a column-reverse scroller", () => {
    const rect = withLayout({
      card: { top: 100, left: 0, width: 400, height: 200 },
      trigger: { top: 250, left: 360, width: 30, height: 30 },
      panel: { top: 282, left: 250, width: 140, height: 120 },
    });

    windowHeight(2000);
    open({ overflowY: "auto", display: "flex", flexDirection: "column-reverse" });

    expect(screen.getByTestId("action-menu-panel").className).toContain("bottom-full");
    rect.mockRestore();
  });

  /** Nothing in the way, nothing moved: the common case renders as it always did. */
  it("leaves a panel that collides with nothing exactly where it was", () => {
    const panel = { top: 132, left: 200, width: 140, height: 80 };
    const rect = withLayout({
      trigger: { top: 100, left: 300, width: 20, height: 30 },
      panel,
    });

    open();

    expect(screen.getByTestId("action-menu-panel").style.transform).toBe("");
    rect.mockRestore();
  });
});

/**
 * ON A PHONE THE ROWS ARE IN THE ONE DRAWER (OSO-1532); from `sm` up they
 * stay in the panel by the button. Decided when the menu opens.
 */
describe("ActionMenu — phone or not", () => {
  function phone(matches: boolean) {
    vi.stubGlobal(
      "matchMedia",
      vi.fn((query: string) => ({
        matches: matches && query === PHONE,
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
      })),
    );
  }
  afterEach(() => {
    act(() => resetDrawer());
    vi.unstubAllGlobals();
  });
  const menu = () => (
    <>
      <ActionMenu label="Handlinger for dette opslag">
        <ActionMenuItem onSelect={() => {}}>Redigér</ActionMenuItem>
        <ActionMenuItem onSelect={() => {}}>Slet</ActionMenuItem>
      </ActionMenu>
      <DrawerHost />
    </>
  );

  it("opens in the drawer on a phone, named by its trigger, focus on the first row", () => {
    phone(true);
    render(menu());
    fireEvent.click(screen.getByRole("button", { name: "Handlinger for dette opslag" }));

    const drawer = screen.getByRole("dialog", { name: "Handlinger for dette opslag" });
    const edit = within(drawer).getByRole("menuitem", { name: "Redigér" });
    expect(document.activeElement).toBe(edit);
    // The arrow keys still walk the rows.
    fireEvent.keyDown(edit, { key: "ArrowDown" });
    expect(document.activeElement).toBe(within(drawer).getByRole("menuitem", { name: "Slet" }));
  });

  it("closes the drawer when a row is chosen, and from its scrim's Escape", () => {
    phone(true);
    render(menu());
    const trigger = screen.getByRole("button", { name: "Handlinger for dette opslag" });
    fireEvent.click(trigger);
    fireEvent.click(screen.getByRole("menuitem", { name: "Slet" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(trigger).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(trigger);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  /** OSO-1640: a short desktop window answers `isPhone`, and the drawer is outside the dropdown. */
  it("never uses the drawer in a header dropdown, and draws the panel fixed by its trigger", () => {
    phone(true);
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return this.getAttribute("role") === "menu"
        ? ({ top: 0, bottom: 80, left: 0, right: 200, width: 200, height: 80 } as DOMRect)
        : ({ top: 100, bottom: 128, left: 500, right: 528, width: 28, height: 28 } as DOMRect);
    };
    try {
      render(
        <>
          <ActionMenu label="Handlinger for dette opslag" inDropdown>
            <ActionMenuItem onSelect={() => {}}>Slet</ActionMenuItem>
          </ActionMenu>
          <DrawerHost />
        </>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Handlinger for dette opslag" }));
      expect(screen.queryByRole("dialog")).toBeNull();
      const panel = screen.getByRole("menu");
      // Out of the dropdown list's clip, under the trigger, its right edge on the trigger's.
      expect(panel.className).toContain("fixed");
      expect(panel.style.top).toBe("132px");
      expect(panel.style.left).toBe("328px");
      // A scroll would leave it behind its row: it closes.
      fireEvent.scroll(window);
      expect(screen.queryByRole("menu")).toBeNull();
    } finally {
      Element.prototype.getBoundingClientRect = original;
    }
  });

  it("in a window too short for its rows, takes the roomier side and scrolls there, without closing", () => {
    const original = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: Element) {
      return this.getAttribute("role") === "menu"
        ? ({ top: 0, bottom: 600, left: 0, right: 200, width: 200, height: 600 } as DOMRect)
        : ({ top: 300, bottom: 328, left: 500, right: 528, width: 28, height: 28 } as DOMRect);
    };
    try {
      render(
        <ActionMenu label="Handlinger for dette opslag" inDropdown>
          <ActionMenuItem onSelect={() => {}}>Slet</ActionMenuItem>
        </ActionMenu>,
      );
      fireEvent.click(screen.getByRole("button", { name: "Handlinger for dette opslag" }));
      const panel = screen.getByRole("menu");
      // jsdom's window is 768px: 428px below the trigger, 288px above.
      expect(panel.style.top).toBe("332px");
      expect(panel.style.maxHeight).toBe(`${768 - 8 - 332}px`);
      expect(panel.style.overflowY).toBe("auto");
      expect(panel.style.overscrollBehavior).toBe("contain");
      fireEvent.scroll(panel);
      expect(screen.getByRole("menu")).toBe(panel);
    } finally {
      Element.prototype.getBoundingClientRect = original;
    }
  });

  it("opens in the drawer when it mounts already open", () => {
    phone(true);
    render(
      <>
        <ActionMenu label="Handlinger for dette opslag" open onOpenChange={() => {}}>
          <ActionMenuItem onSelect={() => {}}>Redigér</ActionMenuItem>
        </ActionMenu>
        <DrawerHost />
      </>,
    );
    expect(
      within(screen.getByRole("dialog", { name: "Handlinger for dette opslag" })).getByRole("menuitem", { name: "Redigér" }),
    ).toBeInTheDocument();
  });

  it("stays a panel by its button from `sm` up", () => {
    phone(false);
    render(menu());
    fireEvent.click(screen.getByRole("button", { name: "Handlinger for dette opslag" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(screen.getByTestId("action-menu-panel")).toContainElement(
      screen.getByRole("menuitem", { name: "Redigér" }),
    );
  });
});

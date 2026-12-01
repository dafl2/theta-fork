import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { render, screen, act } from "@testing-library/react";

// The use-counter is cached in a module-level variable, so each test needs a
// fresh copy of the module to observe a different starting count.
async function load() {
  vi.resetModules();
  return {
    ui: await import("../SubmitShortcut"),
    hook: await import("@/lib/hooks/useSubmitShortcut"),
  };
}

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("SubmitHint", () => {
  it("teaches the shortcut to someone who has never used it", async () => {
    const { ui } = await load();
    render(<ui.SubmitHint />);

    // jsdom reports a non-Mac user agent, so the modifier is spelled out.
    expect(screen.getByText("Ctrl")).toBeDefined();
    expect(screen.getAllByText("Enter").length).toBe(2);
  });

  it("retires itself once the shortcut has been used enough times", async () => {
    localStorage.setItem("theta:submit-shortcut-uses", "3");
    const { ui } = await load();
    const { container } = render(<ui.SubmitHint />);

    expect(container.firstChild).toBeNull();
  });

  it("stays collapsed until focus while the text is still one line", async () => {
    const { ui } = await load();
    const { container } = render(<ui.SubmitHint value="ingen linjeskift" />);

    expect((container.firstChild as HTMLElement).className).toContain("grid-rows-[0fr]");
  });

  it("answers the first linebreak outright, without waiting for focus", async () => {
    const { ui } = await load();
    const { container } = render(<ui.SubmitHint value={"to\nlinjer"} />);

    const hint = container.firstChild as HTMLElement;
    expect(hint.className).toContain("grid-rows-[1fr]");
    expect(hint.className).not.toContain("group-focus-within");
  });

  it("still answers a linebreak for someone the teaching hint has retired for", async () => {
    // OSO-525: the reporter had long since "learned" the shortcut, so the
    // focus hint was gone — but Enter behaving unexpectedly is exactly when
    // the reason is worth stating, however many times you have been told.
    localStorage.setItem("theta:submit-shortcut-uses", "99");
    const { ui } = await load();
    const { container } = render(<ui.SubmitHint value={"to\nlinjer"} />);

    expect(container.firstChild).not.toBeNull();
    expect(screen.getByText("Ctrl")).toBeDefined();
  });

  it("retires live when the shortcut is used while it is on screen", async () => {
    const { ui, hook } = await load();
    const { container } = render(<ui.SubmitHint />);
    expect(container.firstChild).not.toBeNull();

    act(() => {
      hook.recordSubmitShortcutUse();
      hook.recordSubmitShortcutUse();
      hook.recordSubmitShortcutUse();
    });

    expect(container.firstChild).toBeNull();
    expect(localStorage.getItem("theta:submit-shortcut-uses")).toBe("3");
  });
});

describe("SubmitTooltip", () => {
  it("names the action and its shortcut without stealing the button's label", async () => {
    const { ui } = await load();
    render(
      <ui.SubmitTooltip label="Send kommentar" className="relative">
        <button aria-label="Send kommentar">send</button>
      </ui.SubmitTooltip>
    );

    const tip = screen.getByTestId("submit-tooltip");
    // The tooltip text is present for sighted users...
    expect(tip.textContent).toContain("Send kommentar");
    expect(tip.textContent).toContain("Ctrl + Enter");
    // ...but hidden from assistive tech, which reads the button's own label.
    expect(tip).toHaveAttribute("aria-hidden", "true");
  });

  it("does not fight the caller's positioning", async () => {
    // Tailwind emits `relative` after `absolute`, so a hardcoded `relative` on
    // the wrapper would beat the caller's `absolute` no matter the class order
    // — and drop the send button out of the comment field into normal flow.
    const { ui } = await load();
    render(
      <ui.SubmitTooltip label="Send kommentar" className="absolute right-2 bottom-1">
        <button aria-label="Send kommentar">send</button>
      </ui.SubmitTooltip>
    );

    const wrapper = screen.getByTestId("submit-tooltip").parentElement!;
    expect(wrapper.className).toContain("absolute");
    expect(wrapper.className).not.toContain("relative");
  });

  it("keeps showing the shortcut after the inline hint has retired", async () => {
    localStorage.setItem("theta:submit-shortcut-uses", "99");
    const { ui } = await load();
    render(
      <ui.SubmitTooltip label="Send svar" className="relative">
        <button aria-label="Send svar">send</button>
      </ui.SubmitTooltip>
    );

    expect(screen.getByTestId("submit-tooltip").textContent).toContain("Ctrl + Enter");
  });
});

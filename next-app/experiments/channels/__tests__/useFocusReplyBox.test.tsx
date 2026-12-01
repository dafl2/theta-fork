import { describe, it, expect, afterEach, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { useFocusReplyBox } from "../useFocusReplyBox";

/** A panel in the document with an optional reply box, like the thread aside. */
function panel(withBox: boolean) {
  const root = document.createElement("aside");
  if (withBox) root.appendChild(textbox());
  document.body.appendChild(root);
  return { current: root };
}

function textbox() {
  const box = document.createElement("div");
  box.setAttribute("role", "textbox");
  box.tabIndex = 0;
  return box;
}

afterEach(() => {
  document.body.innerHTML = "";
  vi.unstubAllGlobals();
});

describe("useFocusReplyBox", () => {
  it("puts the cursor in the reply box when a thread opens", () => {
    const ref = panel(true);
    renderHook(() => useFocusReplyBox(ref, 7));
    expect(document.activeElement).toBe(ref.current.querySelector('[role="textbox"]'));
  });

  it("waits for a reply box that mounts after the panel (the viewer loads late)", async () => {
    const ref = panel(false);
    renderHook(() => useFocusReplyBox(ref, 7));
    const box = textbox();
    await act(async () => {
      ref.current.appendChild(box);
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(box);
  });

  it("moves the cursor again when another thread opens in the panel", () => {
    const ref = panel(true);
    const { rerender } = renderHook(({ id }) => useFocusReplyBox(ref, id), { initialProps: { id: 7 } });
    const elsewhere = document.body.appendChild(document.createElement("button"));
    elsewhere.focus();
    rerender({ id: 8 });
    expect(document.activeElement).toBe(ref.current.querySelector('[role="textbox"]'));
  });

  it("does not steal focus the reader has moved on with before the box appeared", async () => {
    const ref = panel(false);
    renderHook(() => useFocusReplyBox(ref, 7));
    const composer = document.body.appendChild(document.createElement("textarea"));
    composer.focus();
    await act(async () => {
      ref.current.appendChild(textbox());
      await Promise.resolve();
    });
    expect(document.activeElement).toBe(composer);
  });

  it("leaves a reply box below the fold alone: typing into it would go unseen", () => {
    const ref = panel(true);
    const box = ref.current.querySelector<HTMLElement>('[role="textbox"]')!;
    // A long thread: the panel shows 0–800px, the box sits at 1700px.
    ref.current.getBoundingClientRect = () => new DOMRect(0, 0, 400, 800);
    box.getBoundingClientRect = () => new DOMRect(0, 1700, 400, 60);
    renderHook(() => useFocusReplyBox(ref, 7));
    expect(document.activeElement).toBe(document.body);
  });

  it("leaves focus alone on a touch screen (the keyboard would cover the thread)", () => {
    vi.stubGlobal("matchMedia", () => ({ matches: false }));
    const ref = panel(true);
    renderHook(() => useFocusReplyBox(ref, 7));
    expect(document.activeElement).toBe(document.body);
  });
});

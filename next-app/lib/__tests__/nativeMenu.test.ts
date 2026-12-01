// @vitest-environment jsdom
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { renderHook, act, cleanup } from "@testing-library/react";
import { NATIVE_MENU_EVENT, useNativeLongPress, type NativeMenu } from "../nativeMenu";

/**
 * A LONG-PRESS IN THE APP OPENS THE APP'S MENU — and nowhere else.
 *
 * jsdom has no Touch, so the touch events are plain events carrying `touches`.
 */

const postMessage = vi.fn();
let el: HTMLDivElement;

function touch(type: string, x = 10, y = 10) {
  const e = new Event(type, { bubbles: true });
  Object.defineProperty(e, "touches", { value: type === "touchend" ? [] : [{ clientX: x, clientY: y }] });
  act(() => {
    el.dispatchEvent(e);
  });
}

function mount(menu: NativeMenu | null = { actions: [{ key: "edit", label: "Redigér" }] }) {
  const onSelect = vi.fn();
  renderHook(() => useNativeLongPress({ current: el }, () => menu, onSelect));
  return onSelect;
}

function sent() {
  return postMessage.mock.calls.map(([data]) => JSON.parse(data as string));
}

beforeEach(() => {
  vi.useFakeTimers();
  el = document.createElement("div");
  document.body.appendChild(el);
  document.documentElement.dataset.nativeShell = "1";
  document.documentElement.dataset.nativeMenus = "1";
  (window as unknown as { ReactNativeWebView: unknown }).ReactNativeWebView = { postMessage };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  postMessage.mockReset();
  el.remove();
  document.documentElement.removeAttribute("data-native-shell");
  document.documentElement.removeAttribute("data-native-menus");
  delete (window as unknown as { ReactNativeWebView?: unknown }).ReactNativeWebView;
});

describe("useNativeLongPress", () => {
  it("hands the shell the menu after a held press, and routes the pick back", () => {
    const onSelect = mount();
    touch("touchstart");
    act(() => vi.advanceTimersByTime(450));

    const [msg] = sent();
    expect(msg).toMatchObject({ type: "menu", actions: [{ key: "edit" }] });

    act(() => {
      window.dispatchEvent(new CustomEvent(NATIVE_MENU_EVENT, { detail: { id: msg.id, key: "edit" } }));
    });
    expect(onSelect).toHaveBeenCalledWith({ key: "edit", emoji: undefined });
  });

  it("ignores a pick meant for another menu", () => {
    const onSelect = mount();
    touch("touchstart");
    act(() => vi.advanceTimersByTime(450));
    act(() => {
      window.dispatchEvent(new CustomEvent(NATIVE_MENU_EVENT, { detail: { id: -1, key: "edit" } }));
    });
    expect(onSelect).not.toHaveBeenCalled();
  });

  it("a tap is a tap", () => {
    mount();
    touch("touchstart");
    act(() => vi.advanceTimersByTime(200));
    touch("touchend");
    act(() => vi.advanceTimersByTime(1000));
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("a finger that moves is scrolling", () => {
    mount();
    touch("touchstart", 10, 10);
    touch("touchmove", 10, 40);
    act(() => vi.advanceTimersByTime(1000));
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("does nothing in an app that has not announced the menu", () => {
    // An older bundle: `data-native-shell`, but it would choke on a `menu`.
    document.documentElement.removeAttribute("data-native-menus");
    mount();
    touch("touchstart");
    act(() => vi.advanceTimersByTime(1000));
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("leaves a held press on an open ⋮ menu to the menu", () => {
    mount();
    const panel = document.createElement("div");
    panel.setAttribute("role", "menu");
    const row = document.createElement("button");
    panel.appendChild(row);
    el.appendChild(panel);
    const e = new Event("touchstart", { bubbles: true });
    Object.defineProperty(e, "touches", { value: [{ clientX: 0, clientY: 0 }] });
    act(() => {
      row.dispatchEvent(e);
      vi.advanceTimersByTime(1000);
    });
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("a scroll during the hold is a scroll", () => {
    mount();
    touch("touchstart");
    act(() => {
      window.dispatchEvent(new Event("scroll"));
      vi.advanceTimersByTime(1000);
    });
    expect(postMessage).not.toHaveBeenCalled();
  });

  it("eats the lift-off click, but not the next tap", () => {
    mount();
    const click = () => {
      const e = new MouseEvent("click", { bubbles: true, cancelable: true });
      act(() => {
        el.dispatchEvent(e);
      });
      return e.defaultPrevented;
    };
    touch("touchstart");
    act(() => vi.advanceTimersByTime(450));
    expect(click()).toBe(true);

    touch("touchstart");
    act(() => vi.advanceTimersByTime(450));
    touch("touchstart"); // no lift-off click came; a new tap disarms the guard
    touch("touchend");
    expect(click()).toBe(false);
  });

  it("leaves the browser's long-press to a text field", () => {
    mount();
    const input = document.createElement("textarea");
    el.appendChild(input);
    const e = new Event("touchstart", { bubbles: true });
    Object.defineProperty(e, "touches", { value: [{ clientX: 0, clientY: 0 }] });
    act(() => {
      input.dispatchEvent(e);
      vi.advanceTimersByTime(1000);
    });
    expect(postMessage).not.toHaveBeenCalled();
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
const path = vi.hoisted(() => ({ value: "/notifikationer" }));
vi.mock("next/navigation", () => ({ usePathname: () => path.value }));

import { NoticeHost } from "../NoticeHost";
import { NOTICE_MS, showNotice } from "@/lib/notice";

const box = { left: 100, right: 200, top: 500, bottom: 540, width: 100, height: 40, x: 100, y: 500, toJSON: () => ({}) };
const move = (x: number, y: number, pointerType = "mouse") => {
  const e = new Event("pointermove", { bubbles: true }) as PointerEvent;
  Object.assign(e, { clientX: x, clientY: y, pointerType });
  act(() => void document.dispatchEvent(e));
};

describe("NoticeHost", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(box as DOMRect);
  });
  afterEach(() => {
    act(() => void vi.runAllTimers());
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it("lets clicks through to what lies under it", () => {
    render(<NoticeHost />);
    act(() => showNotice("Linket er kopieret"));
    expect(screen.getByText("Linket er kopieret").className).not.toContain("pointer-events-auto");
    expect(screen.getByRole("status").className).toContain("pointer-events-none");
  });

  it("carries a link on, and only then takes the pointer (OSO-1640)", () => {
    render(<NoticeHost />);
    act(() => showNotice("Gemt.", { href: "/indstillinger/notifikationer", label: "Se alle notifikationsindstillinger" }));
    const link = screen.getByRole("link", { name: "Se alle notifikationsindstillinger" });
    expect(link).toHaveAttribute("href", "/indstillinger/notifikationer");
    expect(screen.getByRole("status")).toHaveTextContent("Gemt. Se alle notifikationsindstillinger");
    expect(link.closest("p")!.className).toContain("pointer-events-auto");
  });

  it("does not fade while it has a link to reach, and closes from its ×", () => {
    render(<NoticeHost />);
    act(() => showNotice("Gemt.", { href: "/indstillinger/notifikationer", label: "Se alle notifikationsindstillinger" }));
    act(() => void vi.advanceTimersByTime(NOTICE_MS * 10));
    expect(screen.getByText("Gemt.", { exact: false })).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Luk" }));
    expect(screen.queryByText("Gemt.", { exact: false })).toBeNull();
  });

  it("stays on the page it was shown on, and does not follow you to the next", () => {
    path.value = location.pathname;
    const { rerender } = render(<NoticeHost />);
    act(() => showNotice("Gemt.", { href: "/indstillinger/notifikationer", label: "Se alle notifikationsindstillinger" }));
    path.value = "/somewhere-else";
    rerender(<NoticeHost />);
    expect(screen.queryByText("Gemt.", { exact: false })).toBeNull();

    // Shown just as the page changed: the page it was shown on is the new one.
    act(() => showNotice("Gemt.", { href: "/indstillinger/notifikationer", label: "Se alle notifikationsindstillinger" }));
    path.value = location.pathname;
    rerender(<NoticeHost />);
    expect(screen.getByText("Gemt.", { exact: false })).toBeInTheDocument();
    path.value = "/notifikationer";
  });

  it("waits while the mouse is on it, and gets its full time when it leaves", () => {
    render(<NoticeHost />);
    act(() => showNotice("Gemt"));
    move(150, 520);
    act(() => void vi.advanceTimersByTime(60_000));
    expect(screen.getByText("Gemt")).toBeInTheDocument();
    move(10, 10);
    act(() => void vi.advanceTimersByTime(NOTICE_MS));
    expect(screen.queryByText("Gemt")).toBeNull();
  });

  it("is not held by a touch", () => {
    render(<NoticeHost />);
    act(() => showNotice("Gemt"));
    move(150, 520, "touch");
    fireEvent.click(document.body);
    act(() => void vi.advanceTimersByTime(NOTICE_MS));
    expect(screen.queryByText("Gemt")).toBeNull();
  });

  it("lets go at a click under it, and when the mouse leaves the window", () => {
    render(<NoticeHost />);
    act(() => showNotice("Gemt"));
    move(150, 520);
    fireEvent.pointerDown(document.body);
    move(151, 521);
    act(() => void vi.advanceTimersByTime(NOTICE_MS));
    expect(screen.queryByText("Gemt")).toBeNull();

    act(() => showNotice("Gemt igen"));
    move(150, 520);
    fireEvent.mouseLeave(document.documentElement);
    act(() => void vi.advanceTimersByTime(NOTICE_MS));
    expect(screen.queryByText("Gemt igen")).toBeNull();
  });
});

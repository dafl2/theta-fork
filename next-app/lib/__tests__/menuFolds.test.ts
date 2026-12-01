// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, renderHook } from "@testing-library/react";
import { __resetMenuFolds, toggleFold, unfoldGroups, useMenuFolds } from "../menuFolds";

/** The side menu's folded sub-groups, remembered in this browser (OSO-1309). */
beforeEach(() => __resetMenuFolds());
afterEach(() => vi.restoreAllMocks());

describe("menuFolds", () => {
  it("starts with nothing folded, folds and unfolds, and keeps it in localStorage", () => {
    const { result } = renderHook(() => useMenuFolds());
    expect([...result.current]).toEqual([]);
    act(() => toggleFold(7));
    expect([...result.current]).toEqual([7]);
    expect(JSON.parse(localStorage.getItem("theta.sideMenu.folds")!)).toEqual([7]);
    act(() => toggleFold(7));
    expect([...result.current]).toEqual([]);
  });

  it("reads what an earlier visit stored", () => {
    localStorage.setItem("theta.sideMenu.folds", JSON.stringify([3, "nonsense", 5]));
    const { result } = renderHook(() => useMenuFolds());
    expect([...result.current]).toEqual([3, 5]);
  });

  it("draws nothing folded when the storage holds something broken", () => {
    localStorage.setItem("theta.sideMenu.folds", "{not json");
    const { result } = renderHook(() => useMenuFolds());
    expect([...result.current]).toEqual([]);
  });

  it("still works, for this tab, when the storage throws", () => {
    vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const { result } = renderHook(() => useMenuFolds());
    expect([...result.current]).toEqual([]);
    act(() => toggleFold(9));
    expect([...result.current]).toEqual([9]);
  });

  it("unfolds the given groups and leaves the others folded", () => {
    const { result } = renderHook(() => useMenuFolds());
    act(() => {
      toggleFold(1);
      toggleFold(2);
      toggleFold(3);
    });
    act(() => unfoldGroups([1, 3, 8]));
    expect([...result.current]).toEqual([2]);
    expect(JSON.parse(localStorage.getItem("theta.sideMenu.folds")!)).toEqual([2]);
  });

  it("keeps at most 100 folds, dropping the oldest", () => {
    for (let id = 1; id <= 101; id++) toggleFold(id);
    const stored = JSON.parse(localStorage.getItem("theta.sideMenu.folds")!) as number[];
    expect(stored).toHaveLength(100);
    expect(stored[0]).toBe(2);
    expect(stored.at(-1)).toBe(101);
  });
});

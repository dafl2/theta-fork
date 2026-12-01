import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { renderHook, act } from "@testing-library/react";
import { moveDraft, useDraft } from "../useDraft";

beforeEach(() => localStorage.clear());
afterEach(() => localStorage.clear());

describe("useDraft", () => {
  it("hydrates an existing saved draft without wiping it", () => {
    localStorage.setItem("theta:draft:post:my-group", "saved text");

    const { result } = renderHook(() => useDraft("post:my-group"));

    expect(result.current.value).toBe("saved text");
    // Hydration must not clear the persisted value.
    expect(localStorage.getItem("theta:draft:post:my-group")).toBe("saved text");
  });

  it("persists changes to localStorage", () => {
    const { result } = renderHook(() => useDraft("comment:42"));

    act(() => result.current.setValue("a reply in progress"));

    expect(localStorage.getItem("theta:draft:comment:42")).toBe(
      "a reply in progress"
    );
  });

  it("removes the entry when cleared", () => {
    localStorage.setItem("theta:draft:comment:42", "old");
    const { result } = renderHook(() => useDraft("comment:42"));

    act(() => result.current.clear());

    expect(result.current.value).toBe("");
    expect(localStorage.getItem("theta:draft:comment:42")).toBeNull();
  });

  it("removes the entry when the draft is emptied", () => {
    const { result } = renderHook(() => useDraft("comment:42"));

    act(() => result.current.setValue("typed"));
    expect(localStorage.getItem("theta:draft:comment:42")).toBe("typed");

    act(() => result.current.setValue(""));
    expect(localStorage.getItem("theta:draft:comment:42")).toBeNull();
  });

  it("does not touch localStorage when scope is null (state-only)", () => {
    const { result } = renderHook(() => useDraft(null));

    act(() => result.current.setValue("ephemeral"));

    expect(result.current.value).toBe("ephemeral");
    expect(localStorage.length).toBe(0);
  });

  it("keeps separate drafts per scope", () => {
    const a = renderHook(() => useDraft("comment:1"));
    const b = renderHook(() => useDraft("comment:2"));

    act(() => a.result.current.setValue("first"));
    act(() => b.result.current.setValue("second"));

    expect(localStorage.getItem("theta:draft:comment:1")).toBe("first");
    expect(localStorage.getItem("theta:draft:comment:2")).toBe("second");
  });
});

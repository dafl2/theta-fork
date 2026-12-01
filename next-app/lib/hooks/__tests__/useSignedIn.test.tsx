import { describe, it, expect, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useSignedIn } from "../useSignedIn";

let meState: { data?: unknown; isPending: boolean; isError: boolean };
vi.mock("@/lib/hooks/useConversations", () => ({ useMe: () => meState }));

/**
 * `false` NAVIGATES AWAY from the settings pages (OSO-923), so only a `/me`
 * that answered `null` may produce it. Anything unanswered — pending, or an
 * error even with older data kept — is `undefined`.
 */
describe("useSignedIn", () => {
  it.each([
    ["pending", { data: undefined, isPending: true, isError: false }, undefined],
    ["an error with no data", { data: undefined, isPending: false, isError: true }, undefined],
    ["a failed refetch keeping data", { data: { id: 7 }, isPending: false, isError: true }, undefined],
    ["/me answering null", { data: null, isPending: false, isError: false }, false],
    ["/me answering a user", { data: { id: 7 }, isPending: false, isError: false }, true],
  ])("%s", (_label, state, expected) => {
    meState = state;
    expect(renderHook(() => useSignedIn()).result.current).toBe(expected);
  });
});

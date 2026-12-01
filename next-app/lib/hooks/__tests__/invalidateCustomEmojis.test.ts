import { describe, expect, it, vi } from "vitest";
import { QueryClient } from "@tanstack/react-query";
import { customEmojisKey, invalidateCustomEmojis } from "../useGroupPage";

/**
 * `customEmojiCount` is on the GROUP DOCUMENT, not on the emoji list, so
 * invalidating the list alone left the Emojis tab decided by a stale number
 * until a reload (OSO-484). Both keys, or the pair drifts again.
 */
describe("invalidateCustomEmojis", () => {
  it("invalidates the group's emoji list and every cached group document", () => {
    const queryClient = new QueryClient();
    const spy = vi.spyOn(queryClient, "invalidateQueries").mockResolvedValue();

    invalidateCustomEmojis(queryClient, 7);

    const keys = spy.mock.calls.map((c) => c[0]?.queryKey);
    // The literal, deliberately: this is the one place that pins the wire
    // shape independently of the factory, so a change to the factory has to
    // pass through a test that spells the key out.
    expect(keys).toContainEqual(["custom-emojis", 7]);
    // The prefix, not one spelling: a group document is cached under its id on
    // one screen and its slug on another.
    expect(keys).toContainEqual(["v1", "group"]);
  });

  /**
   * OSO-494 — the point of the key factory, tested as a round trip rather than
   * as a spelling. Five read sites used to write this key out by hand; what
   * matters is not which characters they used but that a list cached by a
   * reader is actually reached by the invalidator.
   *
   * The failure mode this guards is silent: a key that matches nothing
   * invalidates nothing, no error is raised, and the symptom is a count that
   * does not move. Asserting a string cannot catch that — the string can be
   * wrong in both places at once.
   */
  it("actually reaches a list cached under the factory's key", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(customEmojisKey(7), { items: [] });
    expect(queryClient.getQueryState(customEmojisKey(7))?.isInvalidated).toBe(false);

    invalidateCustomEmojis(queryClient, 7);

    expect(queryClient.getQueryState(customEmojisKey(7))?.isInvalidated).toBe(true);
  });

  it("leaves another group's list alone", () => {
    const queryClient = new QueryClient();
    queryClient.setQueryData(customEmojisKey(7), { items: [] });
    queryClient.setQueryData(customEmojisKey(8), { items: [] });

    invalidateCustomEmojis(queryClient, 7);

    expect(queryClient.getQueryState(customEmojisKey(8))?.isInvalidated).toBe(false);
  });

});

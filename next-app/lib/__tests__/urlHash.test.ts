// @vitest-environment jsdom
import { describe, it, expect, vi } from "vitest";
import { getHashVisit, hashOfVisit, subscribeToUrlHash } from "../urlHash";

/**
 * Next navigates with `history.pushState`, which fires no `hashchange` — so a
 * notification link to another comment on the page already open went
 * unnoticed, and its target stayed folded.
 */
describe("subscribeToUrlHash", () => {
  it("hears a pushState navigation that changes only the hash", async () => {
    const onChange = vi.fn();
    const unsubscribe = subscribeToUrlHash(onChange);

    window.history.pushState({}, "", "#kommentar-9");
    await Promise.resolve();

    expect(onChange).toHaveBeenCalled();
    expect(hashOfVisit(getHashVisit())).toBe("#kommentar-9");
    unsubscribe();
  });

  it("stops hearing it after unsubscribing", async () => {
    const onChange = vi.fn();
    subscribeToUrlHash(onChange)();

    window.history.pushState({}, "", "#kommentar-10");
    await Promise.resolve();

    expect(onChange).not.toHaveBeenCalled();
  });
});

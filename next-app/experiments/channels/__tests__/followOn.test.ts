import { describe, it, expect } from "vitest";
import type { PostCard } from "@theta/api-client";
import { isFollowOn } from "../followOn";

const t0 = Date.parse("2026-09-28T10:00:00Z");
const row = (over: Record<string, unknown> = {}, minutes = 0) =>
  ({
    author: { id: 10, isBot: false },
    isAnonymous: false,
    title: null,
    broadcast: null,
    editedAt: null,
    isHidden: false,
    createdAt: new Date(t0 + minutes * 60_000).toISOString(),
    ...over,
  }) as unknown as PostCard;

describe("isFollowOn", () => {
  it("joins the same author's next line within five minutes", () => {
    expect(isFollowOn(row({}, 4), row(), false)).toBe(true);
  });

  it("starts a new header after five minutes, for another author, or under a divider", () => {
    expect(isFollowOn(row({}, 5), row(), false)).toBe(false);
    expect(isFollowOn(row({ author: { id: 11 } }, 1), row(), false)).toBe(false);
    expect(isFollowOn(row({}, 1), row(), true)).toBe(false);
    expect(isFollowOn(row(), undefined, false)).toBe(false);
  });

  it("keeps anonymous, authorless, bot, titled and broadcast posts whole", () => {
    expect(isFollowOn(row({ isAnonymous: true }, 1), row(), false)).toBe(false);
    expect(isFollowOn(row({}, 1), row({ isAnonymous: true }), false)).toBe(false);
    expect(isFollowOn(row({ author: null }, 1), row({ author: null }), false)).toBe(false);
    expect(isFollowOn(row({ author: { id: 10, isBot: true } }, 1), row({ author: { id: 10, isBot: true } }), false)).toBe(false);
    expect(isFollowOn(row({ title: "Referat" }, 1), row(), false)).toBe(false);
    expect(isFollowOn(row({ broadcast: { parent: { slug: "a", name: "A" } } }, 1), row(), false)).toBe(false);
  });

  it("keeps an edited or held post whole, so its mark stays beside the time", () => {
    expect(isFollowOn(row({ editedAt: new Date(t0 + 3 * 60_000).toISOString() }, 1), row(), false)).toBe(false);
    expect(isFollowOn(row({ isHidden: true }, 1), row(), false)).toBe(false);
    // Only the row's own marks count: the line above may be edited.
    expect(isFollowOn(row({}, 1), row({ editedAt: new Date(t0).toISOString() }), false)).toBe(true);
  });

  it("keeps a deleted reply's placeholder apart from its neighbours", () => {
    expect(isFollowOn(row({ state: "removed" }, 1), row(), false)).toBe(false);
    expect(isFollowOn(row({}, 1), row({ state: "removed" }), false)).toBe(false);
  });
});

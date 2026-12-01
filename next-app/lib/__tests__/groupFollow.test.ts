import { describe, expect, it } from "vitest";
import { isFollowable } from "../groupFollow";

/** OSO-1524 review round 1: the clients' "Følg gruppen" follows the server's rule exactly. */
describe("isFollowable", () => {
  it("is a public top-level group or a public open sub-group", () => {
    expect(isFollowable({ privacyLevel: "public_group", audience: null })).toBe(true);
    expect(isFollowable({ privacyLevel: "public_group", audience: "open" })).toBe(true);
  });

  it("is not a members-only sub-group, a private or a hidden group, nor an audience it does not know", () => {
    expect(isFollowable({ privacyLevel: "public_group", audience: "members_only" })).toBe(false);
    expect(isFollowable({ privacyLevel: "public_group", audience: "someday_new" })).toBe(false);
    expect(isFollowable({ privacyLevel: "private_group", audience: null })).toBe(false);
    expect(isFollowable({ privacyLevel: "secret_group", audience: null })).toBe(false);
  });
});

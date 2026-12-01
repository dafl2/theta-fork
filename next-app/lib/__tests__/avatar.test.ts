import { describe, expect, it } from "vitest";
import { isGroupAvatarUrl, isLetterAvatarUrl, letterAvatarFallbackUrl } from "../avatar";

describe("isLetterAvatarUrl", () => {
  it.each([
    ["the live /api/v1 route (hyphen)", "/api/v1/media/letter-avatars/S/96.png"],
    ["the migrated Discourse form (underscore)", "/images/letter_avatar/s/96.png"],
    ["missing", null],
    ["empty", ""],
  ])("%s counts as no picture", (_label, url) => {
    expect(isLetterAvatarUrl(url)).toBe(true);
  });

  it("an uploaded avatar is a real picture", () => {
    expect(isLetterAvatarUrl("/api/v1/media/4711/s96")).toBe(false);
  });
});

describe("isGroupAvatarUrl", () => {
  it("knows a conversation composite from a single face", () => {
    expect(isGroupAvatarUrl("/api/v1/media/group-avatars/12/N.3/48.png?sig=k1.x")).toBe(true);
    expect(isGroupAvatarUrl("/api/v1/media/letter-avatars/N/3/48.png")).toBe(false);
    expect(isGroupAvatarUrl(null)).toBe(false);
  });
});

describe("letterAvatarFallbackUrl", () => {
  it("is the server's colourless letter route for the name's first letter", () => {
    expect(letterAvatarFallbackUrl(" Åse")).toBe("/api/v1/media/letter-avatars/%C3%85/96.png");
    expect(letterAvatarFallbackUrl("")).toBe("/api/v1/media/letter-avatars/%3F/96.png");
  });
});

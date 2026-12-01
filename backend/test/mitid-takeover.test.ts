import { describe, expect, it } from "vitest";
import { maskEmail, openTakeover, sealTakeover, TAKEOVER_TTL_S } from "../src/modules/auth/mitid-takeover.ts";

describe("the MitID takeover token (OSO-1606)", () => {
  const claim = { userId: 7, ownerId: 3, cprHash: "ab".repeat(32) };

  it("opens what it sealed, under the same secret only", () => {
    const token = sealTakeover("secret", claim);
    expect(openTakeover("secret", token)).toEqual(claim);
    expect(openTakeover("another", token)).toBeNull();
    // Sealed, not merely signed: the HMAC is not readable in the token.
    expect(Buffer.from(token, "base64url").toString("latin1")).not.toContain(claim.cprHash);
  });

  it("is void after ten minutes, and when anything in it is changed", () => {
    const now = Date.now();
    const token = sealTakeover("secret", claim, now);
    expect(openTakeover("secret", token, now + (TAKEOVER_TTL_S - 1) * 1000)).toEqual(claim);
    expect(openTakeover("secret", token, now + (TAKEOVER_TTL_S + 2) * 1000)).toBeNull();
    const raw = Buffer.from(token, "base64url");
    raw[raw.length - 1]! ^= 1;
    expect(openTakeover("secret", raw.toString("base64url"))).toBeNull();
    expect(openTakeover("secret", "")).toBeNull();
  });

  it("masks an address to its first letters and its top-level domain", () => {
    expect(maskEmail("ops@team.example.com")).toBe("o•••@t•••.com");
    expect(maskEmail("a@b.co.uk")).toBe("a•••@b•••.uk");
    expect(maskEmail("x@localhost")).toBe("x•••@l•••");
    expect(maskEmail("broken")).toBe("•••");
  });
});

import { describe, it, expect } from "vitest";
import { cn } from "../cn";

describe("cn", () => {
  it("keeps only the later class when two share a Tailwind property", () => {
    expect(cn("text-sm", "text-base")).toBe("text-base");
  });

  it("resolves a caller override regardless of utility emission order", () => {
    // Pinned from a real primitive: a plain filter+join joiner let h-12/px-4
    // win (their utilities happened to emit later) but silently dropped
    // text-base/rounded-full overrides (theirs emitted earlier).
    const base = "h-10 px-3 text-sm rounded-md";
    expect(cn(base, "h-12 px-4 text-base rounded-full")).toBe(
      "h-12 px-4 text-base rounded-full",
    );
  });

  it("knows the radius tokens, so a caller's radius replaces the primitive's", () => {
    expect(cn("rounded-card", "rounded-2xl")).toBe("rounded-2xl");
    expect(cn("rounded-control", "rounded-full")).toBe("rounded-full");
    expect(cn("rounded-xl", "rounded-t-card")).toBe("rounded-xl rounded-t-card");
  });

  it("filters out falsy values", () => {
    expect(cn("a", false, null, undefined, "b")).toBe("a b");
  });

  it("leaves non-conflicting classes untouched", () => {
    expect(cn("flex items-center", "gap-2")).toBe("flex items-center gap-2");
  });
});

import { describe, it, expect } from "vitest";
import type { Group } from "@theta/api-client";
import { canCreateSubGroup } from "../GroupRowMenu";

const group = (administer: boolean, createSubGroup: boolean) =>
  ({ can: { administer, createSubGroup } }) as unknown as Group;

describe("canCreateSubGroup", () => {
  it("follows the server's verdict: offered where it may create one", () => {
    expect(canCreateSubGroup(group(true, true))).toBe(true);
  });

  it("is not offered to a plain member, nor at the bottom level (an admin there may not)", () => {
    expect(canCreateSubGroup(group(false, false))).toBe(false);
    expect(canCreateSubGroup(group(true, false))).toBe(false);
  });
});

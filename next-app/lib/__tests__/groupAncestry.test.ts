import { describe, it, expect } from "vitest";
import type { Group } from "@theta/api-client";
import { aroundPath, directParent, isSubGroup, nearestAncestor, pathText, spokenPath } from "../groupAncestry";

const a = (id: number, name: string, depth: number) => ({ id, slug: String(id), name, depth }) as Group["ancestors"][number];

describe("where a group sits, read off depth and ancestors (never parentGroup)", () => {
  it("is a sub-group by depth, even when no ancestor is visible", () => {
    expect(isSubGroup({ depth: 1 })).toBe(false);
    expect(isSubGroup({ depth: 2 })).toBe(true);
    expect(isSubGroup({ depth: 3 })).toBe(true);
  });

  it("finds the direct parent by its depth, and none when it is hidden", () => {
    const root = a(1, "Horne Land", 1);
    const mid = a(2, "Udvalg", 2);
    expect(directParent({ depth: 3, ancestors: [root, mid] })).toBe(mid);
    // The Skjult middle is not sent: the root is not the direct parent.
    expect(directParent({ depth: 3, ancestors: [root] })).toBeNull();
    expect(directParent({ depth: 1, ancestors: [] })).toBeNull();
    // ...but it is the nearest way back up.
    expect(nearestAncestor({ ancestors: [root] })).toBe(root);
  });

  it("writes the path root first, for the eye and for the ear", () => {
    const path = [a(1, "Horne Land", 1), a(2, "Udvalg", 2)];
    expect(pathText(path)).toBe("Horne Land › Udvalg");
    expect(spokenPath(path)).toBe("Horne Land, Udvalg");
  });
});

describe("a line around a path (OSO-1552)", () => {
  it("cuts the line where the path goes, in either word order, keeping the spaces", () => {
    expect(aroundPath((p) => `Undergruppe af ${p}`)).toEqual(["Undergruppe af\u00a0", ""]);
    expect(aroundPath((p) => `${p}: eqimattat ataaniittut`)).toEqual(["", ": eqimattat ataaniittut"]);
    expect(aroundPath((p) => `Sub ${p} of`)).toEqual(["Sub\u00a0", "\u00a0of"]);
  });
});

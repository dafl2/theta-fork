import { describe, it, expect } from "vitest";
import type { Group } from "@theta/api-client";
import { channelTree } from "../channelTree";

function group(id: number, parent?: { id: number; name: string }, isFavourite = false): Group {
  return {
    id,
    slug: `g${id}`,
    name: `Group ${id}`,
    isFavourite,
    parentGroup: parent ? { id: parent.id, slug: `g${parent.id}`, name: parent.name } : null,
  } as unknown as Group;
}

const shape = (groups: Group[]) =>
  channelTree(groups).map((n) =>
    n.kind === "group"
      ? [n.group.id, n.children.map((c) => c.id)]
      : [`heading ${n.parent.id}`, n.children.map((c) => c.id)],
  );

describe("channelTree", () => {
  it("nests a sub-group under a parent you are also in, whatever the order", () => {
    expect(shape([group(2, { id: 1, name: "P" }), group(3), group(1)])).toEqual([
      [1, [2]],
      [3, []],
    ]);
  });

  it("puts favourites first, then sorts by name — not by the API's latest-post order", () => {
    expect(shape([group(1), group(2), group(3, undefined, true)])).toEqual([
      [3, []],
      [1, []],
      [2, []],
    ]);
  });

  it("gives a sub-group whose parent you are not in a heading, placed where its first sub-group sorts", () => {
    expect(
      shape([
        group(4),
        group(11, { id: 9, name: "Not mine" }),
        group(3),
        group(10, { id: 9, name: "Not mine" }),
      ]),
    ).toEqual([
      ["heading 9", [10, 11]],
      [3, []],
      [4, []],
    ]);
  });

  it("is empty for no groups", () => {
    expect(channelTree([])).toEqual([]);
  });
});

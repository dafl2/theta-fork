import { describe, expect, it } from "vitest";
import { buildGroupTree, moveInTree, treeOrder, treePath, visibleRows, type TreeGroup } from "../groupTree";

/**
 * MINE GRUPPER AS A TREE (OSO-1309): a sub-group under its nearest ancestor
 * in the list (OSO-1507), three levels at most; anything else at the top.
 */
type G = TreeGroup & { name: string };
const top = (id: number, name = `G${id}`): G => ({ id, name, depth: 1, ancestors: [] });
/** A group at `chain.length + 1` deep, its ancestors (root first) as the viewer may see them. */
const under = (id: number, chain: number[], name = `G${id}`): G => ({
  id,
  name,
  depth: chain.length + 1,
  ancestors: chain.map((a, i) => ({ id: a, depth: i + 1 })),
});

/** The tree as `name@level`, top to bottom. */
const shape = (groups: G[], collapsed: number[] = []) =>
  visibleRows(buildGroupTree(groups), new Set(collapsed)).map((r) => `${r.group.name}@${r.level}`);

describe("buildGroupTree", () => {
  it("nests a sub-group under its parent when the parent is in the list", () => {
    expect(shape([top(1, "Horne Land"), under(2, [1], "Udvalg"), top(3, "Strikkeklub")])).toEqual([
      "Horne Land@1",
      "Udvalg@2",
      "Strikkeklub@1",
    ]);
  });

  it("nests three levels", () => {
    expect(shape([under(3, [1, 2]), top(1), under(2, [1])])).toEqual(["G1@1", "G2@2", "G3@3"]);
  });

  it("keeps a sub-group whose parent is not in the list at the top", () => {
    expect(shape([under(2, [1]), top(3)])).toEqual(["G2@1", "G3@1"]);
  });

  it("nests a sub-sub-group under the grandparent when the middle group is not in the list (OSO-1507)", () => {
    // An admin of Horne Land who is in Festudvalg, not in Udvalg.
    expect(shape([top(1, "Horne Land"), top(4, "Strikkeklub"), under(3, [1, 2], "Festudvalg")])).toEqual([
      "Horne Land@1",
      "Festudvalg@2",
      "Strikkeklub@1",
    ]);
    // A Skjult middle group the viewer cannot see is not in the chain at all: the same.
    const hidden: G = { id: 3, name: "G3", depth: 3, ancestors: [{ id: 1, depth: 1 }] };
    expect(shape([top(1), hidden])).toEqual(["G1@1", "G3@2"]);
  });

  it("prefers the nearest ancestor in the list over a farther one", () => {
    expect(shape([top(1), under(2, [1]), under(3, [1, 2])])).toEqual(["G1@1", "G2@2", "G3@3"]);
  });

  it("moves a sub-sub-group under the grandparent among its siblings", () => {
    const list = [top(1), under(4, [1]), under(3, [1, 2])];
    const order = treeOrder(list);
    expect(order.map((g) => g.id)).toEqual([1, 4, 3]);
    expect(treeOrder(moveInTree(order, 2, 1)!.order).map((g) => g.id)).toEqual([1, 3, 4]);
  });

  it("keeps the list's order among siblings and among the top-level groups", () => {
    expect(shape([top(9), under(5, [9]), top(1), under(7, [9]), under(6, [9])])).toEqual([
      "G9@1",
      "G5@2",
      "G7@2",
      "G6@2",
      "G1@1",
    ]);
  });

  it("puts every group out once, even for a parent loop the server never sends", () => {
    const a: G = { id: 1, name: "A", depth: 2, ancestors: [{ id: 2, depth: 1 }] };
    const b: G = { id: 2, name: "B", depth: 2, ancestors: [{ id: 1, depth: 1 }] };
    const self: G = { id: 3, name: "C", depth: 2, ancestors: [{ id: 3, depth: 1 }] };
    const rows = shape([a, b, self]);
    expect(rows).toHaveLength(3);
    expect(rows).toContain("C@1");
    expect(new Set(rows.map((r) => r.split("@")[0]))).toEqual(new Set(["A", "B", "C"]));
  });

  it("never goes past three levels", () => {
    const fourth: G = { id: 4, name: "G4", depth: 4, ancestors: [1, 2, 3].map((id, i) => ({ id, depth: i + 1 })) };
    expect(shape([top(1), under(2, [1]), under(3, [1, 2]), fourth])).toEqual(["G1@1", "G2@2", "G3@3", "G4@1"]);
  });

  it("puts every group at the top, without throwing, when a backend from before the chain sends no ancestors", () => {
    const old = [{ id: 1, name: "G1", depth: 1 }, { id: 2, name: "G2", depth: 2 }] as G[];
    expect(shape(old)).toEqual(["G1@1", "G2@1"]);
  });
});

describe("treeOrder", () => {
  it("is every group as the unfolded tree draws them, and saved as is gives the same tree back", () => {
    const saved = [under(3, [1, 2]), top(1), top(4), under(2, [1])];
    expect(treeOrder(saved).map((g) => g.id)).toEqual([1, 2, 3, 4]);
    expect(shape(treeOrder(saved))).toEqual(shape(saved));
  });
});

describe("visibleRows", () => {
  const list = [top(1), under(2, [1]), under(3, [1, 2]), top(4)];

  it("leaves out everything under a folded group, and says which rows are under each", () => {
    expect(shape(list, [1])).toEqual(["G1@1", "G4@1"]);
    expect(shape(list, [2])).toEqual(["G1@1", "G2@2", "G4@1"]);
    const rows = visibleRows(buildGroupTree(list), new Set([2]));
    expect(rows.map((r) => [r.group.id, r.childIds, r.collapsed])).toEqual([
      [1, [2], false],
      [2, [3], true],
      [4, [], false],
    ]);
  });

  it("does not call a group without sub-groups folded", () => {
    expect(visibleRows(buildGroupTree([top(4)]), new Set([4]))[0]?.collapsed).toBe(false);
  });
});

describe("moveInTree", () => {
  // Horne Land > Udvalg > Festudvalg, Strikkeklub, Køb og salg: the order ⇅ lists.
  const order = treeOrder([top(1, "H"), under(2, [1], "U"), under(3, [1, 2], "F"), top(4, "S"), top(5, "K")]);
  const drawn = (r: ReturnType<typeof moveInTree<G>>) => (r ? treeOrder(r.order).map((g) => g.name).join("") : null);

  it("moves a group and says where the tree then draws it", () => {
    const r = moveInTree(order, 4, 0);
    expect(drawn(r)).toBe("KHUFS");
    expect(r?.at).toBe(0);
    // A parent takes its sub-groups along.
    const down = moveInTree(order, 0, 4);
    expect(drawn(down)).toBe("SKHUF");
    expect(down?.at).toBe(2);
  });

  it("gives nothing to save when the tree's order stays the same", () => {
    expect(moveInTree(order, 1, 0)).toBeNull(); // Udvalg above its parent
    expect(moveInTree(order, 3, 2)).toBeNull(); // Strikkeklub onto Festudvalg
    expect(moveInTree(order, 2, 2)).toBeNull();
  });

  it("steps one place up or down past a whole subtree", () => {
    expect(drawn(moveInTree(order, 3, 2, true))).toBe("SHUFK"); // Strikkeklub, Flyt op
    expect(drawn(moveInTree(order, 0, 1, true))).toBe("SHUFK"); // Horne Land, Flyt ned
    expect(moveInTree(order, 3, 2, true)?.at).toBe(0);
  });

  it("gives nothing when no place that way changes the order: an only sub-group", () => {
    expect(moveInTree(order, 1, 2, true)).toBeNull(); // Udvalg, Flyt ned
    expect(moveInTree(order, 1, 0, true)).toBeNull(); // Udvalg, Flyt op
    expect(moveInTree(order, 4, 5, true)).toBeNull(); // past the end
  });
});

describe("treePath", () => {
  it("lists the groups a row is drawn under, top first", () => {
    const tree = buildGroupTree([top(1), under(2, [1]), under(3, [1, 2]), top(4)]);
    expect(treePath(tree, 3)).toEqual([1, 2]);
    expect(treePath(tree, 4)).toEqual([]);
    expect(treePath(tree, 9)).toEqual([]);
  });

  it("leaves out a group the row is not drawn under", () => {
    // In Horne Land and Festudvalg, not in Udvalg: Festudvalg is under Horne Land.
    expect(treePath(buildGroupTree([top(1), under(3, [1, 2])]), 3)).toEqual([1]);
    expect(treePath(buildGroupTree([under(3, [1, 2]), top(4)]), 3)).toEqual([]);
  });
});

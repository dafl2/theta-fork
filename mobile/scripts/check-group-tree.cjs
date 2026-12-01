/**
 * Mine grupper as a tree (OSO-1309): src/groups/groupTree.ts against the same
 * cases as the web's lib/__tests__/groupTree.test.ts, and the remembered folds
 * (src/groups/foldState.ts) over a stand-in SecureStore. No test runner in
 * mobile/, so plain asserts; run from mobile/:
 *
 *   node scripts/check-group-tree.cjs
 */
const path = require("path");
const fs = require("fs");
const os = require("os");
const assert = require("assert");
const ts = require(path.resolve("node_modules/typescript"));
const out = fs.mkdtempSync(path.join(os.tmpdir(), "check-group-tree-"));
const load = (f) => {
  const js = ts.transpileModule(fs.readFileSync(f, "utf8"), { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020 } }).outputText;
  const file = path.join(out, path.basename(f).replace(/\.ts$/, ".js"));
  fs.writeFileSync(file, js);
  delete require.cache[file];
  return require(file);
};
const eq = (a, b) => assert.deepStrictEqual(a, b);

// The tree.
const { buildGroupTree, visibleRows, treeOrder, moveInTree } = load("src/groups/groupTree.ts");
const top = (id) => ({ id, name: `G${id}`, depth: 1, ancestors: [] });
const under = (id, chain) => ({ id, name: `G${id}`, depth: chain.length + 1, ancestors: chain.map((a, i) => ({ id: a, depth: i + 1 })) });
const shape = (groups, collapsed = []) => visibleRows(buildGroupTree(groups), new Set(collapsed)).map((r) => `${r.group.name}@${r.level}`);

// Under its parent when the parent is in the list; three levels.
eq(shape([under(3, [1, 2]), top(1), under(2, [1]), top(4)]), ["G1@1", "G2@2", "G3@3", "G4@1"]);
// The parent is not one of yours: at the top.
eq(shape([under(2, [1]), top(3)]), ["G2@1", "G3@1"]);
// The middle group is not one of yours (OSO-1507), or a Skjult one you cannot see: under the grandparent.
eq(shape([top(1), top(4), under(3, [1, 2])]), ["G1@1", "G3@2", "G4@1"]);
eq(shape([top(1), { id: 3, name: "G3", depth: 3, ancestors: [{ id: 1, depth: 1 }] }]), ["G1@1", "G3@2"]);
// The nearest ancestor in the list wins over a farther one.
eq(shape([top(1), under(2, [1]), under(3, [1, 2])]), ["G1@1", "G2@2", "G3@3"]);
// Siblings in the saved order.
eq(shape([top(9), under(5, [9]), top(1), under(7, [9]), under(6, [9])]), ["G9@1", "G5@2", "G7@2", "G6@2", "G1@1"]);
// A parent loop the server never sends: every group, once.
const loop = shape([
  { id: 1, name: "A", depth: 2, ancestors: [{ id: 2, depth: 1 }] },
  { id: 2, name: "B", depth: 2, ancestors: [{ id: 1, depth: 1 }] },
  { id: 3, name: "C", depth: 2, ancestors: [{ id: 3, depth: 1 }] },
]);
eq(loop.length, 3);
eq(new Set(loop.map((r) => r.split("@")[0])), new Set(["A", "B", "C"]));
// Never past three levels.
eq(shape([top(1), under(2, [1]), under(3, [1, 2]), under(4, [1, 2, 3])]), ["G1@1", "G2@2", "G3@3", "G4@1"]);
// Folded: what is under it is left out, the folded group stays.
const list = [top(1), under(2, [1]), under(3, [1, 2]), top(4)];
eq(shape(list, [1]), ["G1@1", "G4@1"]);
eq(shape(list, [2]), ["G1@1", "G2@2", "G4@1"]);
eq(
  visibleRows(buildGroupTree(list), new Set([2, 4])).map((r) => [r.group.id, r.childIds, r.collapsed]),
  [[1, [2], false], [2, [3], true], [4, [], false]],
);
// A backend from before the ancestor chain sends none: every group at the top, nothing thrown.
eq(shape([{ id: 1, name: "G1", depth: 1 }, { id: 2, name: "G2", depth: 2 }]), ["G1@1", "G2@1"]);
// ⇅ lists the tree's order, unfolded; saved as is, it gives the same tree back.
const saved = [under(3, [1, 2]), top(1), top(4), under(2, [1])];
eq(treeOrder(saved).map((g) => g.id), [1, 2, 3, 4]);
eq(shape(treeOrder(saved)), shape(saved));
// A move in that order (the web's moveInTree cases): Horne Land > Udvalg > Festudvalg, Strikkeklub, Køb og salg.
const order = treeOrder([top(1), under(2, [1]), under(3, [1, 2]), top(4), top(5)]);
const drawn = (r) => (r ? treeOrder(r.order).map((g) => g.id) : null);
eq(drawn(moveInTree(order, 4, 0)), [5, 1, 2, 3, 4]);
eq(moveInTree(order, 0, 4).at, 2); // a parent takes its sub-groups along
// Nothing to save when the tree's order stays: the row glides back.
eq(moveInTree(order, 1, 0), null);
eq(moveInTree(order, 3, 2), null);
// Flyt op / Flyt ned step past a whole subtree.
eq(drawn(moveInTree(order, 3, 2, true)), [4, 1, 2, 3, 5]);
eq(drawn(moveInTree(order, 0, 1, true)), [4, 1, 2, 3, 5]);
// An only sub-group has no move at all.
eq([0, 0, 2, 4].map((to) => moveInTree(order, 1, to, true)), [null, null, null, null]);

// The folds, over a SecureStore that can be told to fail, and a React whose hook just reads.
const mod = (name, src) => {
  fs.mkdirSync(path.join(out, "node_modules", name), { recursive: true });
  fs.writeFileSync(path.join(out, "node_modules", name, "index.js"), src);
};
mod("expo-secure-store", `const s = (global.__store = { map: new Map(), broken: false });
exports.getItem = (k) => { if (s.broken) throw new Error("no store"); return s.map.has(k) ? s.map.get(k) : null; };
exports.setItem = (k, v) => { if (s.broken) throw new Error("no store"); s.map.set(k, v); };`);
mod("react", "exports.useSyncExternalStore = (_subscribe, get) => get();");
const store = () => global.__store;

let folds = load("src/groups/foldState.ts");
eq([...folds.useGroupFolds()], []);
folds.toggleGroupFold(7);
folds.toggleGroupFold(8);
folds.toggleGroupFold(7);
eq([...folds.useGroupFolds()], [8]);
eq(JSON.parse(store().map.get("theta.groupFolds")), [8]);
// The next launch reads it back.
folds = load("src/groups/foldState.ts");
eq([...folds.useGroupFolds()], [8]);
// At most 100, the oldest dropped.
for (let id = 100; id < 200; id++) folds.toggleGroupFold(id);
const kept = JSON.parse(store().map.get("theta.groupFolds"));
eq(kept.length, 100);
eq([kept[0], kept[99]], [100, 199]);
// Broken or no store: nothing folded, and a fold still holds for the run.
store().map.set("theta.groupFolds", "{not json");
folds = load("src/groups/foldState.ts");
eq([...folds.useGroupFolds()], []);
store().broken = true;
folds = load("src/groups/foldState.ts");
eq([...folds.useGroupFolds()], []);
folds.toggleGroupFold(5);
eq([...folds.useGroupFolds()], [5]);

// A row's height (OSO-1529): two lines of name fit at the usual text sizes, and
// past them the row grows rather than the name being cut or shrunk.
const { groupRowHeight, NAME_LINES } = load("src/groups/groupTree.ts");
eq(NAME_LINES, 2);
eq(groupRowHeight(0.85), 52);
eq(groupRowHeight(1), 52);
eq(groupRowHeight(1.15), 58);
eq(groupRowHeight(1.3 * 2), 116);

console.log("group tree + folds + row height: all assertions passed");

/**
 * MINE GRUPPER AS A TREE (OSO-1309, spec D16), in the Grupper tab: a
 * sub-group sits under its direct parent when the parent is in the same list,
 * so when you are a member of it; up to three levels. A group none of whose
 * ancestors is in the list (you are in none of them, or they are not listed
 * to you) stays at the top.
 *
 * When the direct parent is not in the list, the group goes under the nearest
 * ancestor that is (OSO-1507): an admin of Horne Land who is in Festudvalg but
 * not in Udvalg sees Festudvalg under Horne Land, not at the top. No row is
 * drawn for the missing middle group. The chain is `ancestors`, never
 * `parentGroup` (plan P13), and it holds only what the viewer may see, so a
 * Skjult middle group the viewer cannot see is skipped the same way. A row's
 * level is its place in the tree, not its depth.
 *
 * Siblings keep the list's own order, the order the viewer saved. Every group
 * comes out exactly once, whatever the input: a parent loop or a fourth level
 * (neither can come from the server) puts the group at the top instead.
 *
 * The web's own copy is next-app/lib/groupTree.ts: the two share no source,
 * so a change to one is a change to both.
 */
export const MAX_LEVELS = 3;

export type TreeGroup = {
  id: number;
  depth: number;
  /** Optional: a backend from before the chain (a rollback, deploys out of order) sends none, and every group is then at the top. */
  ancestors?: readonly { id: number; depth: number }[];
};

export type GroupTreeNode<G> = { group: G; level: number; children: GroupTreeNode<G>[] };

export function buildGroupTree<G extends TreeGroup>(groups: readonly G[]): GroupTreeNode<G>[] {
  const inList = new Set(groups.map((g) => g.id));
  const children = new Map<number, G[]>();
  const roots: G[] = [];
  for (const g of groups) {
    // The nearest ancestor that is in the list, deepest first (OSO-1507).
    const parent = [...(g.ancestors ?? [])]
      .sort((a, b) => b.depth - a.depth)
      .find((a) => a.depth < g.depth && a.id !== g.id && inList.has(a.id))?.id;
    if (parent !== undefined) {
      children.set(parent, [...(children.get(parent) ?? []), g]);
    } else {
      roots.push(g);
    }
  }
  const placed = new Set<number>();
  const place = (g: G, level: number): GroupTreeNode<G> => {
    placed.add(g.id);
    const below =
      level < MAX_LEVELS
        ? (children.get(g.id) ?? []).filter((c) => !placed.has(c.id)).map((c) => place(c, level + 1))
        : [];
    return { group: g, level, children: below };
  };
  const tree = roots.map((g) => place(g, 1));
  // What no root reached (a loop, a fourth level): at the top, in list order.
  for (const g of groups) if (!placed.has(g.id)) tree.push(place(g, 1));
  return tree;
}

export type GroupTreeRow<G> = {
  group: G;
  level: number;
  /** The ids of the rows directly under it; empty for a leaf. */
  childIds: number[];
  collapsed: boolean;
};

/** The rows to draw, top to bottom: everything under a collapsed group is left out. */
export function visibleRows<G extends TreeGroup>(
  tree: readonly GroupTreeNode<G>[],
  collapsed: ReadonlySet<number>,
): GroupTreeRow<G>[] {
  const rows: GroupTreeRow<G>[] = [];
  const walk = (nodes: readonly GroupTreeNode<G>[]) => {
    for (const node of nodes) {
      const childIds = node.children.map((c) => c.group.id);
      const isCollapsed = childIds.length > 0 && collapsed.has(node.group.id);
      rows.push({ group: node.group, level: node.level, childIds, collapsed: isCollapsed });
      if (!isCollapsed) walk(node.children);
    }
  };
  walk(tree);
  return rows;
}

/**
 * EVERY GROUP IN THE ORDER THE TREE DRAWS THEM, fully unfolded: what the list
 * shows while the order changes, so ⇅ does not reshuffle it, and what a move
 * is made in and saved as. Saved unmoved, it gives the same tree back.
 */
export function treeOrder<G extends TreeGroup>(groups: readonly G[]): G[] {
  return visibleRows(buildGroupTree(groups), new Set()).map((r) => r.group);
}

/**
 * THE GROUP AT `from` IN THE TREE'S ORDER (`treeOrder`) MOVED TO `to`: the
 * order to save, and the place the tree then draws it at. A sub-group stays
 * under its parent and a parent takes its sub-groups along, so a move can
 * leave the tree's order as it was (a sub-group above its parent, a parent
 * one place down onto its own sub-group): that is `null`, nothing to save.
 *
 * `stepPast`, for Flyt op and Flyt ned: a place that changes nothing is
 * stepped past, on in the same direction, to the first that does, so one
 * step moves the group past the next subtree. A drag goes where it is let go.
 */
export function moveInTree<G extends TreeGroup>(
  order: readonly G[],
  from: number,
  to: number,
  stepPast = false,
): { order: G[]; at: number } | null {
  const way = Math.sign(to - from);
  const moving = order[from];
  if (!way || !moving) return null;
  for (let place = to; place >= 0 && place < order.length; place += way) {
    const moved = order.filter((g) => g !== moving);
    moved.splice(place, 0, moving);
    const drawn = treeOrder(moved);
    if (drawn.some((g, i) => g.id !== order[i]?.id)) return { order: moved, at: drawn.indexOf(moving) };
    if (!stepPast) break;
  }
  return null;
}

/**
 * A ROW'S NAME GETS TWO LINES (OSO-1529): five sub-groups that all begin
 * "Arbejdsgruppe for …" were told apart only by what one line cut off. At its
 * own size, not shrunk: when two lines at the reader's text size (the phone's
 * × Udseende's) no longer fit in the 52pt row, the row grows instead. That is
 * the limit while the order changes, where every row is one height since the
 * reorder places rows by slot; otherwise a longer name grows its row (OSO-1339).
 */
export const NAME_LINES = 2;
export const NAME_LINE_HEIGHT = 20;
export function groupRowHeight(scale: number): number {
  return Math.max(52, Math.ceil(NAME_LINES * NAME_LINE_HEIGHT * scale) + 12);
}

/**
 * THE GROUP TREE in the app (OSO-1452, OSO-1375, OSO-1361): the rules the
 * screens read off a group's `depth` and `ancestors`, kept free of React
 * Native so scripts/check-subgroups.cjs can run them. The web reads the same
 * fields the same way (plan 3.1): `depth > 1` is "a sub-group", never
 * `parentGroup != null` (a sub-group under a Skjult parent the viewer is not
 * listed to has no `parentGroup`, and no ancestors either).
 */

/** `GET /meta`'s `policy.maxGroupDepth` (D2): group > undergruppe > under-undergruppe. */
export const MAX_GROUP_DEPTH = 3;

type Ancestor = { id: number; slug: string; name: string; depth: number };
/**
 * Both optional HERE, though the wire always sends them: a group document the
 * app kept on disk (src/cache.ts) from before the backend sent the tree has
 * neither, and the snapshot has no version to drop it by. Such a document
 * reads as a top-level group until its refetch, instead of throwing on render
 * (the app has no error boundary).
 */
type Tree<A = Ancestor> = { depth?: number; ancestors?: readonly A[] };

/** The visible ancestors, root first; none on a document kept from before the tree. */
export const ancestorsOf = <A>(g: { ancestors?: readonly A[] }): readonly A[] => g.ancestors ?? [];
const depthOf = (g: { depth?: number }) => g.depth ?? 1;

export const isSubGroup = (g: Pick<Tree, "depth">) => depthOf(g) > 1;

/** The direct parent when it is listed to the viewer (plan P13), else null. */
export const directParent = <A extends Ancestor>(g: Tree<A>): A | null =>
  ancestorsOf(g).find((a) => a.depth === depthOf(g) - 1) ?? null;

/**
 * Where the parent link goes (D12, "Undergruppe af …" in the group's card,
 * the web's GroupParentLink): the nearest ancestor the viewer may see, which
 * is the right target even when the direct parent is left out.
 */
export const nearestAncestor = <A extends Ancestor>(g: Pick<Tree<A>, "ancestors">): A | null => ancestorsOf(g).at(-1) ?? null;

/** The path chip's text (D12): root first, "Horne Land › Udvalg". Ancestors the viewer may not see are not in the list. */
export const groupPath = (g: Pick<Tree<{ name: string }>, "ancestors">) => ancestorsOf(g).map((a) => a.name).join(" › ");

/** What a screen reader hears for the same path: the names with commas, "Horne Land, Udvalg", as the web's spokenPath. */
export const spokenPath = (g: Pick<Tree<{ name: string }>, "ancestors">) => ancestorsOf(g).map((a) => a.name).join(", ");

/** "A", "A og B", "A, B og C" (the leave dialog's list, D8), with the language's "og". */
export function listNames(names: readonly string[], and: string): string {
  if (names.length <= 1) return names[0] ?? "";
  return `${names.slice(0, -1).join(", ")} ${and} ${names[names.length - 1]}`;
}

/**
 * The Undergrupper tab (D2: back at depth 2, OSO-1224's hiding reversed): where
 * there are any, and for whoever may create the first one (OSO-1512, the web's
 * OSO-1506): the tab has Opret undergruppe, so it is not a dead tab.
 */
export const showsSubGroupsTab = (g: { subGroupCount: number; can: { createSubGroup: boolean } }) =>
  g.subGroupCount > 0 || g.can.createSubGroup;

/** Faner's Undergrupper switch: a group that may have sub-groups at all (depth below the cap). */
export const mayHaveSubGroups = (g: Pick<Tree, "depth">) => depthOf(g) < MAX_GROUP_DEPTH;

/**
 * The admin's Undergrupper page: to create one (`can.createSubGroup`, which
 * already says depth < 3), or to see the ones there are. A link that lands
 * there otherwise leaves, as the web's page does.
 */
export const mayOpenSubGroupsAdmin = (g: { subGroupCount: number; can: { administer: boolean; createSubGroup: boolean } }) =>
  g.can.administer && (g.can.createSubGroup || g.subGroupCount > 0);

/** Massepost (D14): a top-level group with sub-groups; it reaches every level below. */
export const mayBroadcast = (g: { depth?: number; subGroupCount: number; can: { administer: boolean } }) =>
  g.can.administer && depthOf(g) === 1 && g.subGroupCount > 0;

type Removed = { status: "active" | "pending" | "invited"; user: { name: string | null } };

/**
 * What the D5 flip dialog says, from `GET /groups/{ref}/audience-preview`:
 * the active people by name, the applications and invitations counted (an
 * open email invitation without a row is an invitation too), the people past
 * the preview's cap of 100, and the cascade's rows below. `empty`: nothing
 * is removed, so the switch saves without asking.
 */
export function flipSummary(p: { removed: readonly Removed[]; removedCount: number; descendantRemovedCount: number; withdrawnInviteCount: number; actorRemoved: boolean }) {
  const active = p.removed.filter((r) => r.status === "active").map((r) => r.user.name ?? "");
  const applications = p.removed.filter((r) => r.status === "pending").length;
  const invitations = p.removed.filter((r) => r.status === "invited").length + p.withdrawnInviteCount;
  return {
    active,
    applications,
    invitations,
    /** Rows the preview counted but did not name (its list stops at 100). */
    unnamed: Math.max(0, p.removedCount - p.removed.length),
    descendants: p.descendantRemovedCount,
    actorRemoved: p.actorRemoved,
    empty: p.removedCount === 0 && p.descendantRemovedCount === 0 && p.withdrawnInviteCount === 0 && !p.actorRemoved,
  };
}

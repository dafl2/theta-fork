import type { Group } from "@theta/api-client";

/** One visible ancestor: `GroupSummary` plus its own `depth`. */
export type GroupAncestor = Group["ancestors"][number];

/**
 * WHERE A GROUP SITS IN ITS TREE (OSO-1452, OSO-1375), read off the wire's
 * `depth` and `ancestors`, never off `parentGroup`.
 *
 * `parentGroup` is the direct parent only when it is listed to the viewer, so
 * `parentGroup != null` used to mean "is a sub-group" and was wrong under a
 * Skjult parent the viewer is not in. `depth` is the group's true depth, and
 * `ancestors` holds only the ancestors the viewer may see, root first, each
 * with its own depth (plan 3.1). `parentGroup` stays on the wire for
 * installed apps and is not read here.
 */

/** A group below another one (depth 2 or 3). */
export function isSubGroup(group: Pick<Group, "depth">): boolean {
  return group.depth > 1;
}

/** The direct parent, when the viewer may see it; `null` otherwise or on a top-level group. */
export function directParent(group: Pick<Group, "depth" | "ancestors">): GroupAncestor | null {
  return group.ancestors.find((a) => a.depth === group.depth - 1) ?? null;
}

/** The nearest ancestor the viewer may see: where the parent link goes (D12, "Undergruppe af …"). */
export function nearestAncestor(group: Pick<Group, "ancestors">): GroupAncestor | null {
  return group.ancestors.at(-1) ?? null;
}

/** The separator between the levels of a path: "Horne Land › Udvalg". */
export const PATH_SEPARATOR = " › ";

/**
 * The nearest ancestor keeps its whole name while anything before it can
 * still give way. A shrink factor of its own, however small, lost it a
 * fraction of a pixel and with that an ellipsis (QA, 320px). Capped at the
 * row, where its own name truncates; the separator rides in front of it, so
 * the levels before it can go all the way to nothing.
 */
export const NEAREST_WHOLE = "shrink-0 max-w-full";

/** "Horne Land › Udvalg": the visible ancestors, root first (D12). */
export function pathText(ancestors: readonly Pick<GroupAncestor, "name">[]): string {
  return ancestors.map((a) => a.name).join(PATH_SEPARATOR);
}

/** What a screen reader hears for a path: the names root first, with commas, not "›". */
export function spokenPath(ancestors: readonly Pick<GroupAncestor, "name">[]): string {
  return ancestors.map((a) => a.name).join(", ");
}

/**
 * A line around a path ("Undergruppe af {path}"; Greenlandic puts the path
 * first), cut where the path goes, so the path alone gives way when the line
 * is long (OSO-1552). A space at the cut is a no-break one: a layout that
 * trims a piece's edges would otherwise eat it.
 */
export function aroundPath(line: (path: string) => string): [before: string, after: string] {
  const mark = "\u0000";
  const [before, after = ""] = line(mark).split(mark);
  return [before.replace(/ $/, " "), after.replace(/^ /, " ")];
}

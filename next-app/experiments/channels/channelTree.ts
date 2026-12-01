import type { Group } from "@theta/api-client";

type ParentSummary = NonNullable<Group["parentGroup"]>;

/**
 * One sidebar entry: a group you are in with its sub-groups under it, or — for
 * a sub-group whose parent you are NOT in — the parent as a heading only, so
 * the sub-group still reads as part of something. Sub-groups are one level
 * deep (`groups_enforce_depth`), so this is the whole shape.
 */
export type ChannelNode =
  | { kind: "group"; group: Group; children: Group[] }
  | { kind: "heading"; parent: ParentSummary; children: Group[] };

/**
 * Favourites first, then by name — NOT the API's `favourite` order, whose
 * tie-break is the latest post: the sidebar is polled, and a list that
 * reshuffles on every new post moves the channel from under the pointer.
 * A heading sits where its first sub-group would.
 */
export function channelTree(unsorted: Group[]): ChannelNode[] {
  const groups = [...unsorted].sort(
    (a, b) => Number(b.isFavourite) - Number(a.isFavourite) || a.name.localeCompare(b.name, "da"),
  );
  const mine = new Set(groups.map((g) => g.id));
  const children = new Map<number, Group[]>();
  for (const g of groups) {
    const parentId = g.parentGroup?.id;
    if (parentId != null && mine.has(parentId)) {
      children.set(parentId, [...(children.get(parentId) ?? []), g]);
    }
  }

  const nodes: ChannelNode[] = [];
  const headings = new Map<number, Extract<ChannelNode, { kind: "heading" }>>();
  for (const g of groups) {
    const parent = g.parentGroup;
    if (!parent) {
      nodes.push({ kind: "group", group: g, children: children.get(g.id) ?? [] });
    } else if (!mine.has(parent.id)) {
      let heading = headings.get(parent.id);
      if (!heading) {
        heading = { kind: "heading", parent, children: [] };
        headings.set(parent.id, heading);
        nodes.push(heading);
      }
      heading.children.push(g);
    }
  }
  return nodes;
}

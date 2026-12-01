import type { Group } from "@theta/api-client";
import type { Conversation } from "@/lib/api/messages";
import { channelTree } from "./channelTree";

/** One row in the Ctrl/Cmd+K switcher (OSO-873). */
export interface SwitchItem {
  key: string;
  kind: "group" | "conversation";
  label: string;
  /** A sub-group's parent, shown beside it and matched after the name. */
  context?: string;
  href: string;
  unread: number;
  avatar?: { url: string | null; name: string };
}

/** The sidebar's groups in the sidebar's order, sub-groups after their parent. */
export function groupItems(groups: Group[]): SwitchItem[] {
  const out: SwitchItem[] = [];
  const add = (g: Group) =>
    out.push({
      key: `g${g.id}`,
      kind: "group",
      label: g.name,
      context: g.parentGroup?.name,
      href: `/gruppe-kanal/${g.slug}`,
      unread: g.unreadCount,
    });
  for (const node of channelTree(groups)) {
    if (node.kind === "group") add(node.group);
    node.children.forEach(add);
  }
  return out;
}

export function conversationItems(
  conversations: Conversation[],
  title: (c: Conversation) => string,
  avatar: (c: Conversation) => SwitchItem["avatar"],
): SwitchItem[] {
  return conversations.map((c) => ({
    key: `c${c.id}`,
    kind: "conversation",
    label: title(c),
    href: `/beskeder/${c.id}`,
    unread: c.unreadCount,
    avatar: avatar(c),
  }));
}

const fold = (s: string) =>
  s.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("da");

/**
 * The items a query keeps, best first: the name starts with it, then a word
 * in the name does, then the name holds it anywhere, then only the parent's
 * name does. Within a rank the input's order stands (the sidebar's), so the
 * list never reshuffles as a letter is added. No query: everything, in order.
 */
export function matchItems(items: SwitchItem[], query: string): SwitchItem[] {
  const q = fold(query.trim());
  if (!q) return items;
  const rank = (item: SwitchItem): number => {
    const name = fold(item.label);
    if (name.startsWith(q)) return 0;
    if (name.split(/[\s\-_,.()/]+/).some((w) => w.startsWith(q))) return 1;
    if (name.includes(q)) return 2;
    if (item.context && fold(item.context).includes(q)) return 3;
    return -1;
  };
  return items
    .map((item, i) => ({ item, i, r: rank(item) }))
    .filter((x) => x.r >= 0)
    .sort((a, b) => a.r - b.r || a.i - b.i)
    .map((x) => x.item);
}

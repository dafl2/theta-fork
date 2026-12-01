/**
 * One of a group's own sidebar cards (OSO-594), as stored: the admin's markdown
 * only, rendered on read like the description (serialize.ts). Rows written by
 * the first preview build also carry a `bodyHtml`/`bodyBlocks`; nothing reads them.
 * Lives outside db/schema so modules may import it.
 *
 * OSO-1510: a card is one of three kinds. A row without `kind` is `text` (every
 * card written before). `subgroups` lists the group's own sub-groups and
 * `groups` the groups an admin picked (`groupIds`, in their order); both are
 * rendered on read for the viewer, so they are always current and never name
 * a group the viewer may not see.
 */
export const SIDEBAR_CARD_KINDS = ["text", "subgroups", "groups"] as const;
export type SidebarCardKind = (typeof SIDEBAR_CARD_KINDS)[number];

export type GroupSidebarCard = {
  kind?: SidebarCardKind;
  title: string;
  /** The markdown of a `text` card; absent on the other kinds. */
  body?: string;
  /** A `groups` card's picks, in order. */
  groupIds?: number[];
};

/** At most this many groups on one "Anbefalede grupper" card. */
export const MAX_SIDEBAR_CARD_GROUPS = 20;

export const cardKind = (card: GroupSidebarCard): SidebarCardKind => card.kind ?? "text";

/**
 * A validated card from a write, as stored: only the fields its kind has, so a
 * stray `body` on a list card (or `groupIds` on a text card) is not kept, and a
 * `text` card is stored as every card before OSO-1510 was.
 */
export function storedCard(card: {
  kind?: SidebarCardKind | undefined;
  title: string;
  body?: string | undefined;
  groupIds?: number[] | undefined;
}): GroupSidebarCard {
  switch (card.kind ?? "text") {
    case "subgroups":
      return { kind: "subgroups", title: card.title };
    case "groups":
      return { kind: "groups", title: card.title, groupIds: [...new Set(card.groupIds ?? [])] };
    default:
      return { title: card.title, body: card.body ?? "" };
  }
}

import type { Group } from "../post/types";
import { showsSubGroupsTab } from "./subgroups";

export type GroupTab = "opslag" | "om" | "begivenheder" | "medlemmer" | "medier" | "dokumenter" | "undergrupper" | "emojis";

/**
 * The group's tabs, as the web orders and hides them (GroupHeader.tsx `tabs`).
 * Every one is native and switches in place under the one header (spec
 * 2026-09-25 §2.5). A reader who may not see the content gets Om alone.
 * Keys only: the labels are in src/i18n/messages/group.ts.
 */
export function tabsFor(group: Group): { key: GroupTab }[] {
  if (!group.can.readContent) return [{ key: "om" }];
  const admin = group.can.moderate;
  const member = group.viewerMembership?.status === "active";
  const tabs: { key: GroupTab }[] = [{ key: "opslag" }, { key: "om" }, { key: "begivenheder" }, { key: "medlemmer" }, { key: "medier" }];
  if (group.documentCount > 0 || admin || group.can.createPost) tabs.push({ key: "dokumenter" });
  // D2 (OSO-1375): a sub-group at depth 2 has its own, as the web's GroupHeader;
  // and an admin who may create the first one gets it empty (OSO-1512).
  if (showsSubGroupsTab(group)) tabs.push({ key: "undergrupper" });
  // Only while the group's emoji are on (the Emojis switch on Faner, as the web's), for admins too.
  const canAddEmojis = admin || (group.customEmojisWhoCanAdd === "members" && member);
  if (group.customEmojisEnabled && (canAddEmojis || group.customEmojiCount > 0)) tabs.push({ key: "emojis" });
  const hidden = group.hiddenTabs ?? [];
  return tabs.filter((x) => x.key === "opslag" || !hidden.includes(x.key));
}

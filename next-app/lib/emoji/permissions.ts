import type { Group } from "@theta/api-client";

/**
 * Who sees what on the Emojis tab, and who is offered "Tilføj emoji" in the
 * composer's `:` list (OSO-1412). Without the group yet: nothing to change.
 *
 * Here rather than beside the upload form in `GroupEmojiSettings.tsx`, so the
 * composer, which is on every page, can ask without importing that form.
 */
export function emojiPermissions(group: Group | undefined) {
  // The emoji POLICY is a group setting, so changing it is `can.administer`.
  const isAdmin = group?.can?.administer ?? false;
  const isMember = group?.viewerMembership?.status === "active";
  const emojisEnabled = group?.customEmojisEnabled ?? true;
  const whoCanAdd = group?.customEmojisWhoCanAdd ?? "admins_only";
  const canAdd = emojisEnabled && (isAdmin || (whoCanAdd === "members" && isMember));
  return { isAdmin, emojisEnabled, canAdd };
}

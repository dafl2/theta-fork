/**
 * A GROUP'S ADDRESS — `/grupper/{id}` (OSO-883).
 *
 * The id is the whole address: a renamed group's links keep working and two
 * groups may share a name. It was `/grupper/{slug}`, a stored name-derived
 * string; that slug survives as `groups.legacy_slug` only so the links made
 * with it still resolve (next-app redirects them).
 *
 * `rest` is the part after the group, with its leading slash: `/opslag/5`.
 */
export function groupPath(groupId: number, rest = ""): string {
  return `/grupper/${groupId}${rest}`;
}

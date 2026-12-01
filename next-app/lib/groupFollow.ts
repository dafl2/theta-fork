/**
 * MAY THIS GROUP BE FOLLOWED (OSO-1524) — the server's own rule
 * (`routes/v1/group-follows.ts`), for the clients' "Følg gruppen": public, and
 * either top-level or an open sub-group. A top-level group's `audience` is
 * `null` on the wire, so `null` is the top-level arm. Shared with the app.
 */
export function isFollowable(group: { privacyLevel: string; audience?: string | null }): boolean {
  return group.privacyLevel === "public_group" && (group.audience == null || group.audience === "open");
}

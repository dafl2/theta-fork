/**
 * The viewer's own groups' cache key (`useMyGroups`) — on its own, so a
 * reader of that list (`knownGroup`) does not pull in the hook.
 */
export const MY_GROUPS_KEY = ["v1", "groups", "mine"] as const;

/** The groups the viewer follows (OSO-1524), `GET /groups?member=following`. Under `["v1", "groups"]`, so a join re-reads it. */
export const FOLLOWED_GROUPS_KEY = ["v1", "groups", "following"] as const;

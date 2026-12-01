/**
 * WHO IS WELCOMED BY THE TWO WELCOME POSTS (`components/WelcomePosts.tsx`,
 * the app's src/screens/WelcomePosts.tsx): the members who signed up from the
 * day they came (designer's call, 2026-11-30). An older member has met the
 * feed already and keeps the prompts they knew — the MitID banner, "Gør din
 * profil færdig" and the no-groups card — rather than finding "Kom godt i
 * gang" dated years back. Plain, so the app can share it.
 */
export const WELCOME_POSTS_SINCE = Date.parse("2026-11-30T00:00:00Z");

/** Whether an account made at `createdAt` is welcomed by the posts instead of the old prompts. */
export function welcomedByPosts(createdAt: string | null | undefined): boolean {
  if (!createdAt) return false;
  const at = Date.parse(createdAt);
  return Number.isFinite(at) && at >= WELCOME_POSTS_SINCE;
}

/**
 * The event a discussion post is in, as the server says it on the post
 * (`discussionEvent`, OSO-1643). A GROUPLESS event's discussion is filed under
 * a hidden host group that answers 404 to everybody, so nothing keyed by the
 * post's group may be asked for or opened; the event stands in for it (its
 * people for @, its scope for files). A server from before the field has no
 * groupless events, so a post without it is a group's.
 */
export type DiscussionEvent = { id: number; groupless: boolean };

/** The groupless event a post is in, or `null` for any other post. */
export function grouplessEventOf(post: object | undefined): number | null {
  const d = (post as { discussionEvent?: DiscussionEvent | null } | undefined)?.discussionEvent;
  return d?.groupless ? d.id : null;
}

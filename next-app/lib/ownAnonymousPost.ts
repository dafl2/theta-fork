/**
 * OSO-1663: THE VIEWER WROTE THIS ANONYMOUS POST. The server withholds
 * `author` on an anonymous post from its author too, but `can.edit` is the
 * author's alone (and not while suspended, when they may not comment or react
 * either), so it answers without a field that says who wrote it. The web and
 * the app both ask it here.
 */
export const isOwnAnonymousPost = (post: { isAnonymous: boolean; can: { edit: boolean } }) =>
  post.isAnonymous && post.can.edit;

/**
 * The posts whose author has said yes to reacting with their name, this
 * session: asked once per post, not before every reaction.
 */
const namedReactionsAllowed = new Set<number>();
export const mayReactNamed = (postId: number) => namedReactionsAllowed.has(postId);
export const allowNamedReactions = (postId: number) => void namedReactionsAllowed.add(postId);

/**
 * The same, for a comment with their name where the group takes no anonymous
 * ones (any more): asked before the first send under the post, this session.
 */
const namedCommentsAllowed = new Set<number>();
export const mayCommentNamed = (postId: number) => namedCommentsAllowed.has(postId);
export const allowNamedComments = (postId: number) => void namedCommentsAllowed.add(postId);

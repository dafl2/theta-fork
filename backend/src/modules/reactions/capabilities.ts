import { participates, type PostViewer } from "../content/capabilities.ts";
import { pollIsClosed } from "./polls.ts";

/**
 * WHAT MAY THIS VIEWER DO TO THIS POLL, AND TO THIS CUSTOM EMOJI?
 *
 * Spec D11 / §1.9 mechanism 3: the `can` block a representation carries is
 * produced by the SAME function the route enforces with. Not a copy of the
 * rule — the function. `src/modules/content/capabilities.ts` is the same idea
 * for posts and comments and carries the long argument for why; this is the
 * reactions domain's half.
 *
 * Everything here is a pure function of already-loaded facts. Nothing in this
 * file touches the database.
 */

export interface PollCapabilities {
  vote: boolean;
}

export interface PollSubject {
  /** `open` or `closed`. A closed poll accepts no ballot, from anybody. */
  status: string;
  /**
   * `polls.close_at`. REQUIRED, and part of "is it closed" together with
   * `status` — see `pollIsClosed`. Optional would let a call site default it
   * to `null` and quietly promise `vote: true` on a poll that closed an hour
   * ago (OSO-462).
   */
  closeAt: Date | null;
  /**
   * THE POST THE BALLOT HANGS ON IS HELD FOR REVIEW.
   *
   * A per-SUBJECT fact rather than a per-principal one — exactly the shape and
   * exactly the reason `PostSubject.hasFlagged` is one. It is REQUIRED and not
   * optional so a new call site cannot default it to `false` and ship a ballot
   * whose button 404s; a caller that cannot answer it must find out.
   */
  postIsHidden: boolean;
}

/**
 * MAY THIS VIEWER CAST A BALLOT?
 *
 * TWO FACTS, and both are enforced by `PUT /posts/{id}/polls/{pollId}/vote`:
 *
 *  1. AN ACTIVE MEMBERSHIP on the post's group. §2.6 gives voting the `member`
 *     rule, and ruling 4 makes the same call for comments and reactions:
 *     reading a public group's feed is not the same permission as taking part
 *     in it. The legacy `/polls/vote` handler asked only for a session, so any
 *     signed-in stranger could vote in any public group's poll — a real change,
 *     and the same shape as the reaction route's `requireMembership`.
 *  2. THE POLL IS OPEN. `status !== "open"` is a `422` from both verbs, so a
 *     ballot drawn as live on a closed poll is a button that fails.
 *  3. THE POST IS NOT HELD. Both verbs resolve their subject through
 *     `routes/v1/posts.ts#requireReactablePost` ->
 *     `reactionsRepo.findVisiblePost`, which filters `hidden_at IS NULL` FOR
 *     EVERYONE — "the author and a moderator may SEE a held post, and neither
 *     may keep INTERACTING with it". This arm was missing, and it was the last
 *     one left of the class: MEASURED on a post held by `approval_mode` in a
 *     public group, read at `GET /api/v1/posts/{id}` by its AUTHOR and by a
 *     MODERATOR (the two principals the detail read admits),
 *
 *       data.polls[0].can.vote                        -> true
 *       PUT    /api/v1/posts/{id}/polls/{poll}/vote   -> 404
 *       DELETE /api/v1/posts/{id}/polls/{poll}/vote   -> 404
 *
 *     on the same document whose `can.react` is already `false` for the same
 *     reason, through the same reader. D11 binds `can` to the enforced
 *     predicate in both directions, so the ballot takes the same arm the
 *     reaction does.
 *
 * NOT "has the viewer already voted": changing a ballot is the product
 * ("Skift svar"), and a PUT that REPLACES the whole selection is idempotent by
 * construction. Retracting is `DELETE`, and retracting nothing is a 200.
 */
export function pollCapabilities(
  poll: PollSubject,
  viewer: PostViewer,
): PollCapabilities {
  return {
    // `pollIsClosed`, not `status === "open"`: a poll whose `close_at` has
    // passed is closed, and nothing ever writes the column (OSO-462). The vote
    // endpoint refuses on the same predicate, so this promise is one the
    // server keeps.
    vote: participates(viewer) && !pollIsClosed(poll) && !poll.postIsHidden,
  };
}

export interface CustomEmojiCapabilities {
  delete: boolean;
}

/**
 * The facts a custom-emoji decision is made from, all already loaded by the
 * routes that decide.
 */
export interface EmojiViewer {
  id: number | null;
  /** An ACTIVE membership row on the group. */
  isActiveMember: boolean;
  /** OSO-1105: suspended — may still remove their own emoji, not add one. */
  isSuspended: boolean;
  /**
   * `app_is_group_admin()` — the SAME SQL function the RLS write policies call,
   * so parent-group admin inheritance is honoured identically by the service
   * layer and by the database (QR5's write arm). Platform staff is folded in
   * by the caller, which keeps the WRITE bypass QR4 describes without giving
   * staff an ambient READ bypass (ruling 3).
   */
  isGroupAdmin: boolean;
}

/**
 * MAY THIS VIEWER REMOVE THIS EMOJI? — **the creator WHILE STILL AN ACTIVE
 * MEMBER, or a group admin.**
 *
 * THIS REVERSES QR11, AND THE REVERSAL IS A RULING, NOT AN OVERSIGHT.
 * `Theta::CustomEmojisController#destroy` was group-admin-only, and the port
 * first reproduced that deliberately, on the rationale that "an emoji is
 * group-wide furniture". Spec §6.1 ruling 5 overrides it, on the ground that
 * the plugin never explained the rule and the person who added a bad emoji is
 * the person who wants it gone.
 *
 * Nothing breaks when a member removes one: a reaction SNAPSHOTS the emoji's
 * URL at write time (`resolveEmoji` in routes/v1/posts.ts), so every existing
 * reaction keeps rendering after the emoji row is gone. That is what makes the
 * old rationale not load-bearing.
 *
 * The QR11 row in the register is updated in the same commit, so the two
 * documents do not disagree about which rule is in force.
 *
 * "CREATOR" MEANS A CREATOR WHO IS STILL AN ACTIVE MEMBER.
 * Ruling 5's argument is "the person who added a bad emoji is the person who
 * wants it gone" — it is about which MEMBER may act, and it says nothing about
 * somebody the group has since thrown out. Without the membership term a user
 * whose `memberships.status` is `banned` or `expelled` keeps mutating the
 * group's shared furniture: the group is public, so the route's `groupExists`
 * guard still admits them and the row still resolves. The same holds for
 * somebody who simply left.
 *
 * It is exactly the term `canAddCustomEmoji` already requires below, so the
 * two halves of "may I change this group's emoji set" now agree.
 *
 * THE ROUTE CALLS THIS FUNCTION rather than restating it. It used to
 * re-implement `isCreator || isGroupAdmin` inline, which made `can.delete` and
 * the refusal two copies of one rule — and the moment this membership term was
 * added to one of them, the wire would have drawn a button the route answers
 * 403 to. That is the D11 failure the `can` block exists to prevent, so the
 * correspondence is structural and not a test's job alone.
 */
export function customEmojiCapabilities(
  emoji: { createdById: number | null },
  viewer: EmojiViewer,
): CustomEmojiCapabilities {
  const isCreator =
    viewer.id != null &&
    emoji.createdById != null &&
    emoji.createdById === viewer.id;
  return { delete: (isCreator && viewer.isActiveMember) || viewer.isGroupAdmin };
}

/**
 * MAY THIS VIEWER ADD AN EMOJI TO THIS GROUP?
 *
 * `Theta::CustomEmojisController#ensure_can_add_emojis`, ported exactly: the
 * feature must be on, and then either group admins only or any active member,
 * per `custom_emojis_who_can_add`.
 *
 * It is the predicate `POST /groups/{ref}/emojis` enforces, so the two cannot
 * drift — and it is the one the group's own `can` block should be computed
 * from once `GroupAccessRow` carries the two columns (see the hand-off note in
 * the build log: today the emoji admin page derives it in the client from
 * `customEmojisEnabled + customEmojisWhoCanAdd + role`, which is exactly the
 * C21/D11 shape this port exists to remove).
 */
export function canAddCustomEmoji(
  settings: { customEmojisEnabled: boolean; customEmojisWhoCanAdd: string },
  viewer: EmojiViewer,
): boolean {
  if (!settings.customEmojisEnabled) return false;
  if (settings.customEmojisWhoCanAdd === "admins_only") return viewer.isGroupAdmin;
  return (viewer.isActiveMember && !viewer.isSuspended) || viewer.isGroupAdmin;
}

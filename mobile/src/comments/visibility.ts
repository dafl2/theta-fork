import { useSyncExternalStore } from "react";

import { computeVisibility, EMPTY_ID_SET, gapCounts, toBranches, withGuaranteed, type Gap } from "../../../next-app/lib/commentVisibility";
import { ownCommentIds, subscribeToOwnComments } from "../../../next-app/lib/ownComments";
import type { Block } from "../post/types";

/**
 * WHICH COMMENTS A THREAD SHOWS, AND WHERE ITS "+" BUTTONS GO — the web's
 * comment view (OSO-646: next-app/components/CommentThread.tsx and the reply
 * half of CommentItem.tsx), flattened into rows for a list.
 *
 * The arithmetic is the web's own code (`commentVisibility.ts`); which rows
 * are guaranteed (unread, linked, own, the 10) mirrors CommentThread's:
 * a card shows its first 3 top-level comments, oldest first — or, on the home
 * feed with something new, only the new ones; the post screen shows 10, a
 * notification's comments counted in. Replies are folded behind "Vis svar (N)";
 * an unread or linked reply shows with the 3 before it. What is hidden sits
 * behind one button per run, which reveals 3 at a time — and no button hides
 * fewer than 3: those are simply shown. A comment the reader wrote here never
 * folds. Checked by `node scripts/check-comment-view.cjs`.
 */

const CARD_COMMENTS = 3;
const SCREEN_COMMENTS = 10;
/** An unread or linked reply brings the 3 replies before it as its lead-in. */
const REPLY_CONTEXT_BEFORE = 3;

type ThreadComment = { id: number; parentId: number | null; depth?: number; replyCount: number; author?: { id: number } | null; bodyBlocks?: Block[] | null };

/** The reply's body opens with an @-mention of `parent`'s author — the tag "Svar" writes (OSO-596). */
const opensWithMentionOf = (reply: ThreadComment, parent: ThreadComment) => {
  const first = reply.bodyBlocks?.[0];
  const inline = first?.type === "paragraph" ? first.content[0] : undefined;
  return inline?.type === "mention" && inline.userId != null && inline.userId === parent.author?.id;
};

export type GapRow = { kind: "gap"; key: string; level: "comment" | "reply"; gap: Gap; count: number | null };
export type ThreadRow<C> =
  | {
      kind: "comment";
      key: string;
      comment: C;
      /** Drawn one indent in, under its top-level comment. */
      reply: boolean;
      /**
       * A reply to a reply: the comment it answers (native names its author in an @-chip) —
       * null when the body already opens with that @-mention, so the name isn't shown twice (OSO-914).
       */
      replyTo: C | null;
    }
  | GapRow;

export type ThreadView = {
  /** Home feed only: new since the last visit. Any at all swaps the first 3 for these. */
  unread?: ReadonlySet<number>;
  /** A notification's comments (`#kommentar-9,7,4`): always shown. */
  targets?: ReadonlySet<number>;
  /** What the "+" buttons have revealed. */
  revealed: ReadonlySet<number>;
  /** The post screen: 10 rather than 3. */
  screen?: boolean;
  /** The post's true top-level count, so a card's partial preview still quotes the right number. */
  totalTopLevel?: number;
};

const gapKey = (prefix: string, g: Gap) => `gap-${prefix}-${g.beforeId ?? "start"}-${g.afterId ?? "end"}`;

export function threadRows<C extends ThreadComment>(comments: readonly C[], view: ThreadView, own: ReadonlySet<number>): ThreadRow<C>[] {
  const unread = view.unread ?? EMPTY_ID_SET;
  const targets = view.targets ?? EMPTY_ID_SET;
  const branches = toBranches(comments);
  const byId = new Map<number, C>(comments.map((c) => [c.id, c]));

  // A comment shows when a reply under it must: an unread, own or linked reply
  // is never folded away with its parent (CommentThread's `guaranteedByReply`).
  const carries = new Set(branches.filter((b) => b.replies.some((r) => unread.has(r.id) || own.has(r.id) || targets.has(r.id))).map((b) => b.comment.id));
  let pinned: ReadonlySet<number> = carries;
  if (view.screen) {
    // What a notification points at, or what is new since the last visit
    // (OSO-633), takes its slots of the 10 first — every one shows.
    const lit = (id: number) => targets.has(id) || unread.has(id);
    const linked = (b: (typeof branches)[number]) => lit(b.comment.id) || b.replies.some((r) => lit(r.id));
    const room = Math.max(0, SCREEN_COMMENTS - branches.filter(linked).length);
    pinned = new Set([...branches.filter((b) => !linked(b)).slice(0, room).map((b) => b.comment.id), ...carries]);
  }
  const top = computeVisibility(
    branches.map((b) => b.comment.id),
    withGuaranteed(unread, targets, own, pinned),
    view.screen || unread.size > 0 ? 0 : CARD_COMMENTS,
    0,
    view.revealed,
  );
  const { segments, counts } = gapCounts(top.segments, view.totalTopLevel, branches.at(-1)?.comment.id ?? null);

  const branchOf = new Map(branches.map((b) => [b.comment.id, b]));
  const rows: ThreadRow<C>[] = [];
  segments.forEach((seg, i) => {
    if (seg.kind === "gap") {
      rows.push({ kind: "gap", key: gapKey("c", seg.gap), level: "comment", gap: seg.gap, count: counts[i] ?? null });
      return;
    }
    const b = branchOf.get(seg.id)!;
    rows.push({ kind: "comment", key: String(b.comment.id), comment: b.comment, reply: false, replyTo: null });
    if (b.replies.length === 0 && b.comment.replyCount === 0) return;
    const replies = computeVisibility(
      b.replies.map((r) => r.id),
      withGuaranteed(unread, targets, own),
      0,
      REPLY_CONTEXT_BEFORE,
      view.revealed,
    );
    const r = gapCounts(replies.segments, b.comment.replyCount, b.replies.at(-1)?.id ?? null);
    r.segments.forEach((rs, j) => {
      if (rs.kind === "gap") {
        rows.push({ kind: "gap", key: gapKey(`r${b.comment.id}`, rs.gap), level: "reply", gap: rs.gap, count: r.counts[j] ?? null });
        return;
      }
      const reply = byId.get(rs.id)!;
      const parent = reply.parentId != null && reply.parentId !== b.comment.id ? byId.get(reply.parentId) : undefined;
      const replyTo = parent && !opensWithMentionOf(reply, parent) ? parent : null;
      rows.push({ kind: "comment", key: String(reply.id), comment: reply, reply: true, replyTo });
    });
  });
  return rows;
}

/** Ids the reader wrote since the app started — the web's store, marked by `useThreadWrites`. */
export function useOwnComments(): ReadonlySet<number> {
  return useSyncExternalStore(subscribeToOwnComments, ownCommentIds, ownCommentIds);
}

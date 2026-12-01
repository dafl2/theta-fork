"use client";

import { Fragment, memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { CommentItem, type ThreadComment } from "./CommentItem";
import { CommentGapButton } from "./CommentGapButton";
import { RevealIn } from "./ui/RevealIn";
import { computeVisibility, EMPTY_ID_SET, gapCounts, toBranches, withGuaranteed, type Branch } from "@/lib/commentVisibility";
import { enterThread } from "@/lib/hooks/useThreadFocus";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cComments";
import { useOwnComments } from "@/lib/hooks/useOwnComments";
import { requestFullThread } from "@/lib/thread";
import { getHashVisit, getServerHashVisit, hashOfVisit, subscribeToUrlHash } from "@/lib/urlHash";
import { isFollowOn } from "@/experiments/channels/followOn";
import { scrollBehavior } from "@/lib/scrollBehavior";

/** Comments show their first 3 by position, oldest-first — everything past
 *  that starts behind a gap button unless it's unread. A highlighted
 *  home-feed card skips these and shows only its highlights. */
const DEFAULT_VISIBLE_COMMENTS = 3;

/** The post page has room for more: 10, highlights included. */
const POST_PAGE_VISIBLE_COMMENTS = 10;

/** `#kommentar-9` or, from a grouped notification, `#kommentar-9,7,4` —
 *  every id is highlighted, the first (the newest) is scrolled to. */
const KOMMENTAR_HASH_RE = /^#kommentar-(\d+(?:,\d+)*)$/;


/**
 * WHICH COMMENTS SHOW BY DEFAULT (OSO-646 comment-view redesign).
 *
 * The first 3, oldest-first, plus every unread one (OSO-622's `unreadIds` —
 * home-feed only), plus whatever a gap button has revealed this mount. A card
 * WITH unread shows only those — the oldest 3 sit behind the leading gap.
 * Everything else sits behind one button per gap: `computeVisibility` splits
 * what's hidden into runs and `revealBatch` (via `CommentGapButton`) decides
 * what one click on a run's button adds — 3 from each edge at once for a run
 * with a visible comment on both sides ("Method C"), 3 from whichever edge is
 * real for the trailing run after the last visible comment.
 *
 * This replaces an older system (four render modes gated on
 * `feedPreview`/`fullThread`/`showAll`/a long-thread cutoff) that turned out
 * both buggy and not well designed, and was removed outright rather than
 * patched — see the OSO-646 branch history for that intermediate,
 * everything-always-shown baseline this was built against.
 *
 * `computeVisibility` runs on whatever `comments` this render actually has —
 * a feed card's seeded preview until a gap button (or another
 * thread-focusing interaction) calls `enterThread` and upgrades it to a real
 * fetch (see `PostCard`'s `useComments` call). A gap's button may reveal
 * fewer ids than the true total until that fetch resolves, and correct
 * itself once it does — it never lies about what it currently has, it just
 * doesn't always have everything yet.
 */
export const CommentThread = memo(function CommentThread({
  comments,
  postId,
  groupId,
  groupSlug,
  currentUserId,
  unreadIds,
  totalTopLevelCount,
  postPage = false,
  row = false,
  postHref = null,
}: {
  comments: ThreadComment[];
  postId: number;
  groupId?: number;
  /** The group's slug, for the @alle capability lookup (OSO-681). */
  groupSlug?: string;
  currentUserId?: number | null;
  /** Which comment ids are new-to-this-viewer (OSO-622) — the frozen
   *  per-mount set from `useUnreadSnapshot`, present only on home-feed cards
   *  with something unread — and its presence is what swaps the oldest-3
   *  default for the highlights. */
  unreadIds?: ReadonlySet<number>;
  /**
   * The post's true top-level comment count (`PostCard.topLevelCommentCount`)
   * — over the WHOLE thread, not just what `comments` carries. A feed card's
   * seed is a bounded preview, so `comments` can hold fewer top-level rows
   * than actually exist; without this, a gap button would quote
   * `hiddenIds.length` — a count of only the rows the seed happens to know
   * about — instead of the truth (see `gapCounts`). Undefined on the detail
   * page, where `comments` always IS the whole thread.
   */
  totalTopLevelCount?: number;
  /** The post page: the first 10 instead of 3, and a notification's
   *  highlights count toward those 10. */
  postPage?: boolean;
  /** The post's page, where a finger's tap on a comment opens it (null on that page). */
  postHref?: string | null;
  /** Channel mode's thread panel: every comment is drawn as a plain row
   *  (see `CommentItem`'s `row`). */
  row?: boolean;
}) {
  // Tracks "#kommentar-N" across in-app navigations too — e.g. clicking a
  // second notification link ("#kommentar-5" -> "#kommentar-9") while already
  // on this page, which Next does with `pushState` and no remount (see
  // lib/urlHash.ts).
  const visit = useSyncExternalStore(subscribeToUrlHash, getHashVisit, getServerHashVisit);
  const hashMatch = KOMMENTAR_HASH_RE.exec(hashOfVisit(visit));
  // THE ANCHOR IS THE COMMENT ID now, not its position in a topic: a post
  // number was only ever a per-topic index and v1 has none.
  const targetIdList = hashMatch ? hashMatch[1]!.split(",").map(Number) : [];
  const targetIds: ReadonlySet<number> = new Set(targetIdList);
  const scrollTargetId = targetIdList[0] ?? null;
  // The visit already handled, so a live-poll refresh of `comments` doesn't
  // re-trigger the scroll — while clicking the same link again does.
  const handledVisitRef = useRef<string | null>(null);
  // Ids the viewer has written this tab — always guaranteed visible, on top
  // of the default-3/unread rule. See lib/ownComments.ts.
  const ownIds = useOwnComments();
  const t = useT(m);
  // Never new to their author — an anonymous one included, which the
  // snapshot's author check cannot see (OSO-633: the post page lights now).
  // Keyed on the count: `ownIds` is one Set, added to in place.
  const ownCount = ownIds.size;
  const unreadNotOwn = useMemo(
    () => (unreadIds && ownCount ? new Set([...unreadIds].filter((id) => !ownIds.has(id))) : unreadIds),
    [unreadIds, ownIds, ownCount],
  );
  // Ids revealed by clicking a gap button this mount — merges with the
  // default-visible set (first 3, plus anything unread) in `computeVisibility`.
  const [revealedIds, setRevealedIds] = useState<Set<number>>(() => new Set());
  const requestThread = () => requestFullThread(postId);
  const revealComments = (ids: number[]) => {
    // A feed card only has its seeded preview until something only a
    // participant does asks for more — see the note in `PostCard`. Revealing
    // a gap is exactly that: it can name ids beyond what the seed carries.
    enterThread(postId);
    setRevealedIds((prev) => {
      const next = new Set(prev);
      ids.forEach((id) => next.add(id));
      return next;
    });
  };

  // Scroll to the targeted comment once it's in the DOM (its highlight is
  // CommentItem's, the same look as an unread comment). The
  // element may not exist on the very first render — the comment tree can
  // still be loading — so retry briefly instead of giving up after one look.
  useEffect(() => {
    if (scrollTargetId == null) return;
    if (handledVisitRef.current === visit) return;

    const elementId = `kommentar-${scrollTargetId}`;
    let cancelled = false;
    let attempts = 0;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const attempt = () => {
      if (cancelled) return;
      const el = document.getElementById(elementId);
      if (el) {
        handledVisitRef.current = visit;
        // THE MIDDLE OF THE SCREEN, not the top: the highlight sits where the
        // eye already is, with the conversation before and after it in view.
        // The bubble itself, not its whole block — a comment's element also
        // holds its replies, and centring all of them could push the comment
        // back up to the top.
        const bubble = document.querySelector(`[data-bubble-of="${scrollTargetId}"]`) ?? el;
        bubble.scrollIntoView({ behavior: scrollBehavior(), block: "center" });
        // Replay the flash on every target — it has already played once if
        // this is the same link clicked again.
        for (const id of targetIdList) {
          const bubble = document.querySelector(`[data-bubble-of="${id}"]`);
          if (!bubble?.classList.contains("unread-flash")) continue;
          bubble.classList.remove("unread-flash");
          void (bubble as HTMLElement).offsetWidth;
          bubble.classList.add("unread-flash");
        }
        return;
      }
      attempts += 1;
      if (attempts < 30) {
        retryTimer = setTimeout(attempt, 150);
      }
    };

    attempt();

    return () => {
      cancelled = true;
      clearTimeout(retryTimer);
    };
    // `targetIdList` is derived from `visit`, so `visit` covers it.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visit, scrollTargetId, comments.length]);

  if (comments.length === 0) return null;

  const branches = toBranches(comments);
  const branchById = new Map(branches.map((b) => [b.comment.id, b]));
  /**
   * A COMMENT SHOWS IF ITS OWN REPLIES DO, NOT ONLY IF IT IS UNREAD ITSELF.
   *
   * `unreadIds` marks a REPLY new without necessarily marking its parent —
   * the parent may have been read ages ago and only just got a fresh answer.
   * Same gap for `ownIds`: replying to a comment outside the default-3 marks
   * the REPLY guaranteed-visible (`CommentItem`'s own `withGuaranteed` call),
   * but says nothing about the parent it hangs off. Left unhandled either
   * way, a parent outside the default-3 stays folded behind a gap button and
   * folds its child away with it — an unread reply hidden behind a button,
   * or the viewer's own reply seeming not to have sent. Both are exactly the
   * outcome the whole redesign exists to rule out. So a branch whose OWN
   * replies include an unread or just-written one is guaranteed visible too
   * — the reply-level `computeVisibility` in `CommentItem` then surfaces the
   * reply itself inside that now-visible parent.
   *
   * The same goes for a notification link's target reply.
   *
   * Kept separate from the `unreadIds` PROP passed to `CommentItem` below:
   * that one alone decides the highlight, and a parent shown only to carry
   * its child isn't itself new (or the viewer's own comment).
   */
  const guaranteedByReply = new Set(
    branches
      .filter((b) =>
        b.replies.some((r) => unreadNotOwn?.has(r.id) || ownIds.has(r.id) || targetIds.has(r.id)),
      )
      .map((b) => b.comment.id),
  );
  /**
   * THE POST PAGE SHOWS 10, AND ITS HIGHLIGHTS ARE PART OF THE 10: the
   * branches a notification points into, or that hold what is new since the
   * last visit (OSO-633), take their slots first — every one of them shows,
   * however many — and the oldest of the rest fill what is left.
   */
  const pinnedOnPostPage = new Set<number>();
  if (postPage) {
    const lit = (id: number) => targetIds.has(id) || (unreadNotOwn?.has(id) ?? false);
    const highlighted = (b: Branch<ThreadComment>) => lit(b.comment.id) || b.replies.some((r) => lit(r.id));
    const room = Math.max(0, POST_PAGE_VISIBLE_COMMENTS - branches.filter(highlighted).length);
    for (const b of branches.filter((b) => !highlighted(b)).slice(0, room)) {
      pinnedOnPostPage.add(b.comment.id);
    }
    for (const id of guaranteedByReply) pinnedOnPostPage.add(id);
  }
  const { segments: rawSegments } = computeVisibility(
    branches.map((b) => b.comment.id),
    withGuaranteed(
      unreadNotOwn ?? EMPTY_ID_SET,
      targetIds,
      ownIds,
      postPage ? pinnedOnPostPage : guaranteedByReply,
    ),
    // A highlighted home-feed card shows its highlights INSTEAD of the oldest
    // 3 — both at once read as two unrelated conversations. The oldest 3 sit
    // behind the leading gap. (The post page has its own 10, above.)
    // Channel mode's thread panel (`row`) shows them ALL: it is opened to read
    // the thread, not a page to scroll past (Niels, OSO-855).
    row ? branches.length : postPage || unreadNotOwn?.size ? 0 : DEFAULT_VISIBLE_COMMENTS,
    0,
    revealedIds,
  );
  const { segments, counts } = gapCounts(
    rawSegments,
    totalTopLevelCount,
    branches.length > 0 ? branches[branches.length - 1]!.comment.id : null,
  );

  /**
   * "N NYE" OVER A FEED CARD'S NEW COMMENTS (OSO-1411). A card with something
   * unread shows only that (above), and what came before it folds into the
   * leading button, which then says "Vis N tidligere kommentarer". The line
   * sits over the first comment that is new or holds a new reply, and stays
   * there when the earlier ones are unfolded above it, so it keeps saying
   * where the new part starts. Only when something does come before it: a
   * card whose every comment is new needs no line.
   *
   * A card goes back to normal by itself: the highlights are frozen per
   * pageview (`useUnreadSnapshot`), and the next visit reads the moved mark.
   */
  const highlights = !row && !postPage && (unreadNotOwn?.size ?? 0) > 0;
  const lit = (id: ThreadComment["id"]) =>
    unreadNotOwn!.has(id) || branchById.get(id)!.replies.some((r) => unreadNotOwn!.has(r.id));
  const firstNew = highlights ? segments.findIndex((s) => s.kind === "item" && lit(s.id)) : -1;

  // Channel mode's thread panel: a reply straight under the same author's,
  // with nothing drawn between them, joins it as in the stream.
  const joinsAbove = (i: number, comment: ThreadComment) => {
    const above = segments[i - 1];
    if (!row || above?.kind !== "item") return false;
    const branch = branchById.get(above.id)!;
    if (branch.replies.length > 0 || branch.comment.replyCount > 0) return false;
    return isFollowOn(comment, branch.comment, false);
  };

  return (
    <div className="mx-gutter border-t border-border py-3 space-y-3">
      {segments.map((seg, i) =>
        seg.kind === "item" ? (
          <Fragment key={seg.id}>
          {i === firstNew && i > 0 && (
            <div className="flex items-center gap-2 text-xs font-semibold text-primary">
              <span>{t.newSince(unreadNotOwn!.size)}</span>
              <span aria-hidden className="h-px flex-1 bg-primary/30" />
            </div>
          )}
          <RevealIn revealed={revealedIds.has(seg.id)}>
            <CommentItem
              comment={branchById.get(seg.id)!.comment}
              postId={postId}
              groupId={groupId}
              groupSlug={groupSlug}
              currentUserId={currentUserId}
              replies={branchById.get(seg.id)!.replies}
              unreadIds={unreadNotOwn}
              revealTargetIds={targetIds}
              row={row}
              followOn={joinsAbove(i, branchById.get(seg.id)!.comment)}
              postHref={postHref}
            />
          </RevealIn>
          </Fragment>
        ) : (
          <CommentGapButton
            key={`gap-${seg.gap.beforeId ?? "start"}-${seg.gap.afterId ?? "end"}`}
            gap={seg.gap}
            kind="comment"
            count={counts[i] ?? null}
            onCountUnknown={requestThread}
            onReveal={revealComments}
            earlier={highlights && i === 0}
          />
        ),
      )}
    </div>
  );
});

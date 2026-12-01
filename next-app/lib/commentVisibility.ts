/**
 * Which comments/replies are visible by default, and how the load buttons
 * behave — OSO-646 comment-view redesign.
 *
 * Oldest-first order throughout, matching the server's own order (§ toBranches
 * below).
 *
 * DEFAULT VISIBILITY: the first `defaultCount` items, plus every unread item
 * (`unreadIds` — the OSO-622 home-feed-only set; empty everywhere else) plus,
 * for each unread item, its own `contextBefore` immediately preceding
 * siblings (comments: 0 — nothing extra; a reply: 3, so a reader lands with
 * some lead-in rather than an orphaned line), plus whatever the reader has
 * explicitly revealed by clicking a load button this mount (`revealedIds`).
 * Comments default to the first 3 by position — except on a home-feed card
 * with highlights, which shows those instead — and replies default to none
 * (so a comment with fewer than `MIN_GAP` replies shows them all).
 *
 * GAPS: whatever isn't visible splits into runs. A run bounded by a visible
 * item on BOTH sides gets ONE button that reveals `REVEAL_BATCH` from each
 * edge at once (`revealBatch`) — meeting in the middle over however many
 * clicks that takes. A run bounded on only one side (before the first shown
 * item, or after the last) gets the same button, but it grows from
 * whichever real edge it has, one `REVEAL_BATCH` at a time. No button ever
 * hides fewer than `MIN_GAP`: such a run is shown (`gapCounts`), and a click
 * that would leave one takes it along.
 *
 * Generic over the id type (`Id extends number`) rather than fixed to plain
 * `number`, so a caller keying a `Map` by the branded `EntityId<"post">`
 * comment ids can use what this returns directly, with no cast.
 */

/** A top-level comment and everything nested under it, in server order. */
export interface Branch<C> {
  comment: C;
  replies: C[];
}

/**
 * `parentId` PLACES EVERY ROW
 *
 * Both shapes a thread arrives in guarantee a parent appears before its
 * reply: `GET /posts/{id}/comments` answers depth-first with `parentId`
 * nulled at the top of what was asked for, and the feed card's bounded
 * preview (`PostComment`) is ancestor-closed and chronological. So one pass
 * over one id-keyed map groups everything: a row whose `parentId` is already
 * placed joins that branch; a row with no placeable parent opens its own.
 * `depth` is not load-bearing here — reading its absence as "every row is a
 * root" is exactly how OSO-439 rendered feed-card replies as top-level
 * comments (the wire had `parentId` the whole time).
 *
 * The depth fallback below covers one narrow edge: `threadPage`'s hydrate can
 * drop a middle row under RLS after the walk found it, leaving a deeper row
 * whose parent is not in the list. Depth-first order says it belongs to the
 * branch that is open at that point.
 *
 * Shared with the app (mobile/src/comments/visibility.ts), which folds the
 * same thread the same way.
 */
export function toBranches<C extends { id: number; parentId: number | null; depth?: number }>(comments: readonly C[]): Branch<C>[] {
  const depthOf = (c: C) => c.depth ?? 0;
  const rootDepth = comments.length > 0 ? Math.min(...comments.map(depthOf)) : 0;
  const branches: Branch<C>[] = [];
  const branchOf = new Map<number, Branch<C>>();
  for (const comment of comments) {
    const owner =
      (comment.parentId != null ? branchOf.get(comment.parentId) : undefined) ??
      (depthOf(comment) > rootDepth ? branches[branches.length - 1] : undefined);
    const branch = owner ?? { comment, replies: [] };
    if (owner) owner.replies.push(comment);
    else branches.push(branch);
    branchOf.set(comment.id, branch);
  }
  return branches;
}

export interface Gap<Id extends number = number> {
  /** Id of the last visible item before this gap, or null if the gap
   *  starts the list. */
  beforeId: Id | null;
  /** Id of the first visible item after this gap, or null if the gap runs
   *  to the end of the list. */
  afterId: Id | null;
  /** Every hidden id in this gap, oldest-first. */
  hiddenIds: Id[];
}

export type Segment<Id extends number = number> = { kind: "item"; id: Id } | { kind: "gap"; gap: Gap<Id> };

/** A stable empty set for call sites with no unread ids (every page but the
 *  home feed) — avoids handing `computeVisibility` a fresh object every
 *  render for no reason. */
export const EMPTY_ID_SET: ReadonlySet<number> = new Set();

export interface VisibilityResult<Id extends number = number> {
  visibleIds: Set<Id>;
  /** The full ordered walk — items to render directly, gaps to render as
   *  one load button — ready to map over. */
  segments: Segment<Id>[];
}

/** How many ids one click reveals from a single edge, or (for a two-edge
 *  gap) from each edge at once. */
export const REVEAL_BATCH = 3;

/**
 * THE SMALLEST GAP WORTH A BUTTON. A button that hides only 1 or 2 costs the
 * reader a click to save them a line or two, so fewer than this are simply
 * shown: a post with under 6 comments shows them all (3 by default + fewer
 * than 3 left), a comment with 1–2 replies shows them, and a click never
 * leaves 1–2 behind — it takes them along (`revealBatch`). Mirrored by the
 * feed preview's selection on the server (`commentPreviewsFor`).
 */
export const MIN_GAP = 3;

/**
 * `unreadIds`, plus whatever else this render wants forced into the
 * guaranteed-visible set `computeVisibility` takes — the `#kommentar-N,M`
 * link's targets (from `CommentThread`'s hash) and/or the ids the
 * viewer has personally written this tab (a set, from `useOwnComments` —
 * see `lib/ownComments.ts` for why a just-published comment can't wait for
 * the default-3/unread rule like everyone else's). Kept apart from
 * `unreadIds` itself: neither a link target nor the viewer's own comment
 * is necessarily unread. Both `CommentThread` (comments) and `CommentItem` (replies) build
 * this the same way, so it lives here rather than twice.
 */
export function withGuaranteed(
  unreadIds: ReadonlySet<number>,
  targetIds: ReadonlySet<number>,
  ownIds: ReadonlySet<number>,
  /**
   * Comment-level only: top-level ids whose own replies include an unread
   * one — a parent shown to carry an unread child, not because it is new
   * itself. See `CommentThread`'s `guaranteedByReply` for why this can't be
   * skipped: `unreadIds` alone marks the reply, never its parent.
   */
  extra: ReadonlySet<number> = EMPTY_ID_SET,
): ReadonlySet<number> {
  if (targetIds.size === 0 && ownIds.size === 0 && extra.size === 0) return unreadIds;
  const guaranteed = new Set(unreadIds);
  for (const id of targetIds) guaranteed.add(id);
  for (const id of ownIds) guaranteed.add(id);
  for (const id of extra) guaranteed.add(id);
  return guaranteed;
}

export function computeVisibility<Id extends number>(
  orderedIds: readonly Id[],
  unreadIds: ReadonlySet<number>,
  defaultCount: number,
  contextBefore: number,
  revealedIds: ReadonlySet<number>,
): VisibilityResult<Id> {
  const visibleIds = new Set<Id>();
  orderedIds.forEach((id, i) => {
    if (i < defaultCount || revealedIds.has(id)) visibleIds.add(id);
  });
  orderedIds.forEach((id, i) => {
    if (!unreadIds.has(id)) return;
    visibleIds.add(id);
    for (let j = Math.max(0, i - contextBefore); j < i; j++) visibleIds.add(orderedIds[j]);
  });

  const segments: Segment<Id>[] = [];
  let i = 0;
  while (i < orderedIds.length) {
    const id = orderedIds[i];
    if (visibleIds.has(id)) {
      segments.push({ kind: "item", id });
      i++;
      continue;
    }
    const beforeId = i > 0 ? orderedIds[i - 1] : null;
    const hiddenIds: Id[] = [];
    while (i < orderedIds.length && !visibleIds.has(orderedIds[i])) {
      hiddenIds.push(orderedIds[i]);
      i++;
    }
    const afterId = i < orderedIds.length ? orderedIds[i] : null;
    segments.push({ kind: "gap", gap: { beforeId, afterId, hiddenIds } });
  }
  return { visibleIds, segments };
}

/**
 * What each gap button may honestly say (OSO-646 bug reports).
 *
 * A feed card starts from a bounded preview, so `hiddenIds` can undercount:
 * rows the preview left out are hidden too, just not known here. `trueTotal`
 * is the real total from the wire (`topLevelCommentCount` for comments,
 * `replyCount` for a comment's replies). The rows nobody here knows about are `trueTotal - visible -
 * known hidden`, and where they go decides the number:
 *
 *   none unknown → every gap's own `hiddenIds.length` is exact
 *   one gap      → the unknowns can only be in it
 *   no gap yet   → one is added after the last row to hold them
 *   two or more  → no way to split them, so every count is `null` — the
 *                  button stays invisible (but in place, no layout shift)
 *                  until the full thread is loaded, then fades in
 *
 * `counts[i]` lines up with `segments[i]`; items get `null` too.
 */
export function gapCounts<Id extends number>(
  rawSegments: readonly Segment<Id>[],
  trueTotal: number | undefined,
  lastId: Id | null,
): { segments: Segment<Id>[]; counts: (number | null)[] } {
  const segments = [...rawSegments];
  const own = (seg: Segment<Id>) => (seg.kind === "gap" ? seg.gap.hiddenIds.length : null);
  const visible = segments.filter((seg) => seg.kind === "item").length;
  const known = segments.reduce((n, seg) => n + (own(seg) ?? 0), 0);
  const unknown = trueTotal == null ? 0 : trueTotal - visible - known;
  if (unknown <= 0) return showSmallGaps(segments, segments.map(own));

  const gaps = segments.filter((seg) => seg.kind === "gap").length;
  if (gaps === 0) {
    segments.push({ kind: "gap", gap: { beforeId: lastId, afterId: null, hiddenIds: [] } });
    return showSmallGaps(segments, segments.map((seg) => (seg.kind === "gap" ? unknown : null)));
  }
  if (gaps === 1) {
    return showSmallGaps(segments, segments.map((seg) => (seg.kind === "gap" ? own(seg)! + unknown : null)));
  }
  return { segments, counts: segments.map(() => null) };
}

/**
 * A gap hiding fewer than `MIN_GAP` gets no button: its rows are shown in its
 * place. Judged by the gap's TRUE count, not the rows at hand — a feed card
 * may hold only some of them. When it doesn't hold them all, the count goes
 * unknown instead, which keeps the (invisible) button in place and asks for
 * the thread (`CommentGapButton`); once the rows land, they show here.
 */
function showSmallGaps<Id extends number>(
  segments: readonly Segment<Id>[],
  counts: readonly (number | null)[],
): { segments: Segment<Id>[]; counts: (number | null)[] } {
  const outSegments: Segment<Id>[] = [];
  const outCounts: (number | null)[] = [];
  segments.forEach((seg, i) => {
    const count = counts[i] ?? null;
    if (seg.kind === "gap" && count != null && count < MIN_GAP) {
      if (seg.gap.hiddenIds.length >= count) {
        for (const id of seg.gap.hiddenIds) {
          outSegments.push({ kind: "item", id });
          outCounts.push(null);
        }
        return;
      }
      outSegments.push(seg);
      outCounts.push(null);
      return;
    }
    outSegments.push(seg);
    outCounts.push(count);
  });
  return { segments: outSegments, counts: outCounts };
}

/** Which ids a click on a gap's button reveals. Two real edges: up to
 *  `REVEAL_BATCH` from each end. One real edge: grows from that edge, toward
 *  the unbounded side. Either way, everything once what would be left is
 *  under `MIN_GAP` — 8 hidden: 3, then all 5. */
export function revealBatch<Id extends number>(gap: Gap<Id>): Id[] {
  const hasBefore = gap.beforeId != null;
  const hasAfter = gap.afterId != null;
  const edges = hasBefore && hasAfter ? 2 : 1;
  if (gap.hiddenIds.length < REVEAL_BATCH * edges + MIN_GAP) return gap.hiddenIds;
  if (hasBefore && hasAfter) {
    return [...gap.hiddenIds.slice(0, REVEAL_BATCH), ...gap.hiddenIds.slice(-REVEAL_BATCH)];
  }
  if (hasAfter) return gap.hiddenIds.slice(-REVEAL_BATCH); // grow up toward the anchor below
  return gap.hiddenIds.slice(0, REVEAL_BATCH); // grow down from the anchor above, or from the top
}

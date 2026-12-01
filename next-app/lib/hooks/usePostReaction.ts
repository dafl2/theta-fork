"use client";

import { useState } from "react";
import {
  useMutation,
  useQueryClient,
  type Query,
  type QueryClient,
} from "@tanstack/react-query";
import { isThetaError, type PostReactions, type ReactionSummary } from "@theta/api-client";
import { removeReaction, setReaction } from "@/lib/api/reactions";
import { useNotice } from "@/components/Notice";
import { patchThreadPosts } from "./useConversation";
import { useVerificationGate } from "./useVerification";

/**
 * Reacting to a post or a comment.
 *
 * `PUT /theta/reactions/{id}` answered `{counts}` for the post it was given and
 * nothing else, so making the button feel instant took `applyOptimisticSwap`
 * (twenty-two lines moving reactor credit between emoji, clamping at zero,
 * dropping empty rows, trying to reproduce `counts_for_post`), `countsEqual` (a
 * sorted-key comparison, to tell a real change from a re-render) and
 * `pendingCountRef` (a count of in-flight mutations, so a 1 Hz poll landing
 * mid-click could not stomp the guess).
 *
 * All three compensated for one thing: the response did not say what the truth
 * was. `PUT /posts/{id}/reaction` returns the complete `ReactionSummary`, the
 * same document the feed serves. So:
 *
 *  - the arithmetic is gone; nothing here computes a count.
 *  - the pending guard is gone. The authoritative summary is spliced into the
 *    query cache the moment it arrives (`applyReactionToCaches`), so the next
 *    tick already agrees — and that splice also deletes the four
 *    `invalidateQueries` calls the old `useToggleReaction` fired per click,
 *    which cost four refetches of the app's most expensive reads per reaction.
 *  - the optimistic step is per emoji (OSO-1242): a clicked pill moves by one
 *    at once (`withPending`), and the server's summary replaces it on arrival.
 */

/**
 * Splice an authoritative summary into every cached document that carries the
 * reacted-to post or comment.
 *
 * Structural rather than key-by-key: the same post appears in the home feed, a
 * group feed, its own detail page and — as a comment — two comment queries,
 * each a different container shape (infinite pages, a page, a bare document).
 * What they share is the shape of the thing being updated: an object with this
 * `id` and a `reactions` field. Matching on that updates all five without this
 * file knowing how any is nested, and without a sixth place spelling out a
 * query key.
 */
/**
 * Is this value the thing we are replacing — a `ReactionSummary`?
 *
 * `"reactions" in record` is not enough, and the gap is not theoretical: a DM
 * `Message` has an `id` (in a different id space, so a collision with a post id
 * is ordinary) and a `reactions` field that is a `MessageReaction[]`, not a
 * `{counts, mine}` document. Matching on the key overwrote a cached message's
 * array with a summary object, and `MessageBubble` then read
 * `message.reactions.length > 0` as `undefined > 0` — pills gone — and threw
 * `TypeError: … .some is not a function` if the reader clicked that message's
 * react button before the next poll repaired it.
 *
 * Matching on the value's shape keeps the structural walk while making it
 * impossible to write a `ReactionSummary` over anything that was not one.
 */
function isReactionSummary(value: unknown): value is ReactionSummary {
  return (
    typeof value === "object" &&
    value !== null &&
    !Array.isArray(value) &&
    Array.isArray((value as { counts?: unknown }).counts)
  );
}

function spliceReactions(node: unknown, postId: number, reactions: ReactionSummary): unknown {
  if (Array.isArray(node)) {
    let changed = false;
    const next = node.map((item) => {
      const updated = spliceReactions(item, postId, reactions);
      if (updated !== item) changed = true;
      return updated;
    });
    return changed ? next : node;
  }
  if (node === null || typeof node !== "object") return node;

  const record = node as Record<string, unknown>;
  if (record.id === postId && isReactionSummary(record.reactions)) {
    return record.reactions === reactions ? node : { ...record, reactions };
  }

  let changed = false;
  const next: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(record)) {
    const updated = spliceReactions(value, postId, reactions);
    if (updated !== value) changed = true;
    next[key] = updated;
  }
  return changed ? next : node;
}

/**
 * `undefined` from the updater means "leave this query alone", and that is not
 * an optimisation. `setQueriesData` visits every cached `["v1", ...]` query, and
 * react-query dispatches a `success` on each one it is handed a value for — even
 * an identical value. That reset `dataUpdatedAt` across the whole cache on every
 * click, restarting every staleTime clock, and cleared the `isInvalidated` flag
 * this function's own caller had just set on the reactor list: react to one post
 * then another, and the first post's reactor list quietly stopped being stale —
 * the original OSO-449 symptom, in an ordinary feed sequence.
 *
 * `spliceReactions` returns the node by reference when it changed nothing, so
 * "did this query contain the post" is one `!==` away.
 */
export function applyReactionToCaches(
  queryClient: QueryClient,
  result: PostReactions
): void {
  queryClient.setQueriesData({ queryKey: ["v1"] }, (data: unknown) => {
    const next = spliceReactions(data, result.postId, result.reactions);
    return next === data ? undefined : next;
  });
  // A chat's cards of this post live in the thread's tiles, not only its cache.
  patchThreadPosts(queryClient, (post) => (post.id === result.postId ? { ...post, reactions: result.reactions } : post));
}

/**
 * THE READS ON THEIR WAY THAT HOLD THIS POST — a feed's poll, a refetch on
 * focus — which a reaction write overtakes. One that set off before the write
 * was committed brings the summary from before it, and landing after the
 * answer was spliced in it put the old state back: a reaction taken back came
 * back (Thea, 2026-11-24). Only a refetch of what is held: a next page being
 * fetched brings other posts, and stopping it would stall the scroll.
 */
function readsInFlight(queryClient: QueryClient, postId: number): Query[] {
  const probe: ReactionSummary = { counts: [], mine: null };
  return queryClient
    .getQueryCache()
    .findAll({ queryKey: ["v1"], fetchStatus: "fetching" })
    .filter(
      (q) =>
        !(q.state.fetchMeta as { fetchMore?: unknown } | null)?.fetchMore &&
        spliceReactions(q.state.data, postId, probe) !== q.state.data,
    );
}

/** Stops those reads (each keeps what it held), to be read again once the write is in. */
async function stopReads(queryClient: QueryClient, postId: number, stopped: Set<Query>): Promise<void> {
  const reads = readsInFlight(queryClient, postId);
  for (const q of reads) stopped.add(q);
  await Promise.all(reads.map((q) => q.cancel({ revert: true })));
}

type Count = ReactionSummary["counts"][number];
type Pending = ReadonlyMap<string, { mine: boolean; url: string | null; inFlight: number }>;
const NONE: Pending = new Map();

/**
 * The summary with the clicks still in flight applied: a pill joined or left
 * moves its count by one, a new emoji goes on the end (where the server puts
 * an emoji first used now), and a pill nobody holds any more goes.
 */
function withPending(counts: readonly Count[], pending: Pending): Count[] {
  if (pending.size === 0) return counts as Count[];
  const next = counts
    .map((c) => {
      const p = pending.get(c.emoji);
      if (p === undefined || p.mine === c.mine) return c;
      return { ...c, mine: p.mine, count: c.count + (p.mine ? 1 : -1) };
    })
    .filter((c) => c.count > 0);
  for (const [emoji, p] of pending) {
    if (p.mine && !counts.some((c) => c.emoji === emoji)) {
      next.push({ emoji, count: 1, url: p.url, mine: true });
    }
  }
  return next;
}

/**
 * Reaction state for one post OR comment. A comment is a post row, so this has
 * always served both. Since OSO-1242 a person may hold several emojis: each
 * pill is a toggle of its own, and so is picking an emoji in the picker.
 *
 * `reactions` is the summary from the document the caller is rendering. It
 * stays the source of truth: the only local state is the clicks not yet
 * answered, one per emoji, held until the server's summary agrees with each.
 */
export function usePostReaction(postId: number, reactions: ReactionSummary) {
  const queryClient = useQueryClient();
  /**
   * Emoji → whether the last click made it mine, and how many of its requests
   * are still out. `url` rides along for a custom emoji (OSO-431): a pill drawn
   * before the server has answered has no other place to get its picture from.
   */
  const [pending, setPending] = useState<Pending>(NONE);
  const [notice, setNotice] = useNotice();
  const { intercept } = useVerificationGate();
  /**
   * One request for `emoji` is answered (`answer`), or failed (`null`). When it
   * was the last one out and the answer says otherwise than the override (a
   * failure, or another device got there first), the document takes over.
   */
  const settle = (emoji: string, answer: ReactionSummary | null) =>
    setPending((p) => {
      const entry = p.get(emoji);
      if (!entry) return p;
      const next = new Map(p);
      const mine = answer?.counts.find((c) => c.emoji === emoji)?.mine ?? false;
      if (entry.inFlight === 1 && (answer === null || mine !== entry.mine)) next.delete(emoji);
      else next.set(emoji, { ...entry, inFlight: entry.inFlight - 1 });
      return next;
    });

  const toggle = useMutation({
    // One post's writes run in order, so its answers land in order: a later
    // tap's summary (which the server built after the earlier one committed)
    // is always the one spliced last.
    scope: { id: `post-reaction-${postId}` },
    // The reads already on their way carry the summary from before this write:
    // stopped here, and again when the answer is in (one may have set off while
    // the write was out), and read again only after it — when they are true.
    onMutate: async () => {
      const stopped = new Set<Query>();
      await stopReads(queryClient, postId, stopped);
      return { stopped };
    },
    mutationFn: ({ emoji, add }: { emoji: string; add: boolean }) =>
      add ? setReaction(postId, emoji) : removeReaction(postId, emoji),
    onSuccess: async (result, { emoji }, context) => {
      await stopReads(queryClient, postId, context.stopped);
      applyReactionToCaches(queryClient, result);
      settle(emoji, result.reactions);
    },
    onSettled: (_result, _error, _vars, context) => {
      const stopped = context?.stopped;
      if (stopped?.size) void queryClient.refetchQueries({ predicate: (q) => stopped.has(q) }).catch(() => {});
    },
    // The write failed, so the document never changed and it is authoritative
    // again for this emoji. The cap on different emojis (a 409) says so in words.
    onError: (error, { emoji }) => {
      settle(emoji, null);
      // The only `conflict` a reaction write answers is the cap; its sentence is the server's.
      if (isThetaError(error, "conflict")) setNotice(error.message);
    },
  });

  /**
   * An override ends once ALL its requests are answered AND the document
   * agrees with it. Either alone flickers: with two quick clicks on one pill
   * the first answer would flash back the state the second click had left, and
   * a poll landing before the answer is spliced would show the pre-click
   * document. Adjusting state during render is React's own escape hatch for
   * this and lands in the same commit rather than one render late.
   */
  const agreed = [...pending].filter(
    ([emoji, p]) =>
      p.inFlight === 0 &&
      (reactions.counts.find((c) => c.emoji === emoji)?.mine ?? false) === p.mine,
  );
  if (agreed.length > 0) {
    const next = new Map(pending);
    for (const [emoji] of agreed) next.delete(emoji);
    setPending(next);
  }

  const counts = withPending(reactions.counts, pending);
  /** Every emoji the viewer holds, for the picker to mark. */
  const mine = counts.filter((c) => c.mine).map((c) => ({ emoji: c.emoji, url: c.url }));

  /** `url` is the picker's, for a custom emoji; standard emoji pass nothing. */
  const handleReact = (emoji: string, url?: string | null) => {
    const add = !counts.some((c) => c.emoji === emoji && c.mine);
    // OSO-1577: read-only until verified; the sheet, not a pill the server takes
    // back. Taking your own reaction OFF is yours to do, and the server lets it.
    if (add && intercept()) return;
    setPending((p) =>
      new Map(p).set(emoji, { mine: add, url: url ?? null, inFlight: (p.get(emoji)?.inFlight ?? 0) + 1 }),
    );
    toggle.mutate({ emoji, add });
  };

  return { counts, mine, handleReact, notice };
}

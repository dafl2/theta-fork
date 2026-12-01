import { withData } from "../../data/context.ts";
import { discoveryRepo } from "../../data/index.ts";
import { runBroadcastMentionFanout } from "../notifications/jobs.ts";
import { renderBroadcastBody } from "./broadcast-fanout.ts";

/**
 * THE BROADCAST FAN-OUT
 *
 * One message from a parent group becomes one post in each targeted
 * sub-group, each with its own comment thread, each stamped with
 * `posts.broadcast_id` so the feed can badge it "fra <overgruppe>".
 *
 * IT IS A JOB, NOT PART OF THE REQUEST. A broadcast into 300 sub-groups is 300
 * post inserts plus the mention rows and mention notifications for every one
 * of them; doing that inside the POST would hold the request (and a database
 * transaction) open for as long as it takes, and the client would time out
 * somewhere in the middle with no way to tell what landed. So the route
 * returns a `pending` broadcast immediately and the frontend polls
 * `GET /theta/groups/:id/broadcasts/:broadcast_id` until `status` is
 * `completed` — which is exactly what
 * `app/grupper/[slug]/admin/massepost/page.tsx` already does.
 *
 * WHAT THE FAN-OUT ACTUALLY COSTS
 *
 * The header above used to claim "300 inserts and 300 notification fan-outs".
 * The inserts were real; the fan-outs were not written — no producer was
 * called and `renderMarkdown` was invoked with no mention map, so `@somebody`
 * in a mass post rendered as plain text, wrote no `post_mentions` row and told
 * nobody (F-7). Both are wired up now, and the cost is deliberately NOT
 * per-target:
 *
 *   phase 1, as the AUTHOR:  1 mention lookup + N post inserts
 *   phase 2, as the SYSTEM:  1 read-back, 1 mention insert (N × M rows),
 *                            1 membership intersection, then `notifyBatch`
 *                            — 5 more statements for the whole audience
 *
 * At N = 300 sub-groups that is ~310 statements, dominated by the post inserts
 * themselves, plus one queue send per recipient whose preferences allow a
 * push. The RECIPIENT count is what matters and it is small by construction: a
 * new top-level post notifies the people it MENTIONS, and — since OSO-395 —
 * the members of that sub-group who opted into `postCreated`, which is off by
 * default. A mention only reaches an active member of one of the targeted
 * sub-groups, and `notifyBroadcastPosts` tells each person ONCE however many
 * targets they belong to, so a body naming M people produces at most M
 * mention notifications. A body naming nobody, which is what a mass post
 * normally is, produces none; what is left is one `postCreated` per opted-in
 * member, again once per person rather than once per sub-group.
 *
 * The queue is not wired up yet: pg-boss is a dependency of this service but
 * nothing starts a boss instance: that belongs in `src/server.ts`/`src/index.ts`,
 * which this domain does not own. Until it exists, `dispatchBroadcast` runs
 * the same handler in-process on the next tick. The seam is deliberate and the
 * handler is written to be enqueued as-is:
 *
 *   - it takes a plain, serialisable payload, no request state;
 *   - it is IDEMPOTENT IN ITS WRITES (`insertBroadcastPost` is ON CONFLICT DO
 *     NOTHING against `posts_broadcast_id_group_id_key`, and the mention rows
 *     against `post_mentions_post_id_user_id_key`), so an at-least-once queue
 *     cannot double-post;
 *   - it owns the whole status transition, so a retry after a crash finishes
 *     the job rather than restarting it.
 *
 * ONE THING IS NOT IDEMPOTENT and is stated rather than hidden: if phase 2
 * fails PART WAY through `notifyBatch`, the retry re-notifies the recipients
 * it already reached. A mention notification arriving twice is the failure
 * mode; making it impossible would mean a unique index on
 * `(user_id, notification_type, post_id)`, which is a migration and a
 * constraint on every other producer, for a crash window measured in
 * milliseconds inside one statement.
 *
 * Replacing the dispatcher with `boss.send("broadcast-fanout", payload)` and a
 * worker calling `runBroadcastFanout` is the entire migration.
 *
 * RUNNING AS THE AUTHOR. The job opens its transaction with the AUTHOR as the
 * RLS viewer — not with a bypass connection. A parent group's admin is not
 * necessarily a member of every sub-group, so the plain `posts_all` policy
 * would reject the insert; `posts_broadcast_insert` (drizzle/0002) admits
 * exactly this row shape and nothing else. The result is that a fan-out can
 * only ever reach groups the author actually administers, and that rule is
 * enforced by the database rather than by this file remembering.
 */

export interface BroadcastFanoutPayload {
  broadcastId: number;
  authorId: number;
  groupIds: number[];
  title: string | null;
  bodyRaw: string;
}

export async function runBroadcastFanout(
  payload: BroadcastFanoutPayload,
): Promise<void> {
  const viewer = { id: payload.authorId, isStaff: false };

  try {
    // ── phase 1: the posts, as the author ────────────────────────────────
    const { mentionedUserIds } = await withData(viewer, async (ctx) => {
      await discoveryRepo.setBroadcastStatus(ctx, payload.broadcastId, "processing");

      const rendered = await renderBroadcastBody(ctx, payload.bodyRaw);

      for (const groupId of payload.groupIds) {
        await discoveryRepo.insertBroadcastPost(ctx, {
          broadcastId: payload.broadcastId,
          groupId,
          authorId: payload.authorId,
          title: payload.title,
          bodyRaw: payload.bodyRaw,
          bodyHtml: rendered.bodyHtml,
          bodyBlocks: rendered.bodyBlocks,
        });
      }

      return rendered;
    });

    // ── phase 2: everything derived from those posts, as the system ──────
    await runBroadcastMentionFanout({
      broadcastId: payload.broadcastId,
      authorId: payload.authorId,
      title: payload.title,
      bodyRaw: payload.bodyRaw,
      mentionedUserIds,
    });

    await withData(viewer, (ctx) =>
      discoveryRepo.setBroadcastStatus(ctx, payload.broadcastId, "completed"),
    );
  } catch (error) {
    // The status is the only thing the UI can see, so a failure has to be
    // recorded outside the transaction that failed.
    await withData(viewer, (ctx) =>
      discoveryRepo.setBroadcastStatus(ctx, payload.broadcastId, "failed"),
    ).catch(() => {});
    throw error;
  }
}

export type BroadcastDispatcher = (
  payload: BroadcastFanoutPayload,
) => void | Promise<void>;

const inProcessDispatcher: BroadcastDispatcher = (payload) => {
  setImmediate(() => {
    void runBroadcastFanout(payload).catch(() => {
      // The broadcast is already marked `failed`; the poll surfaces it.
    });
  });
};

let dispatcher: BroadcastDispatcher = inProcessDispatcher;

/** Test seam, and the hook the queue takes over. */
export function setBroadcastDispatcher(next: BroadcastDispatcher): void {
  dispatcher = next;
}

export function resetBroadcastDispatcher(): void {
  dispatcher = inProcessDispatcher;
}

export function dispatchBroadcast(payload: BroadcastFanoutPayload): void | Promise<void> {
  return dispatcher(payload);
}

import type PgBoss from "pg-boss";
import { jobDuration, jobWait } from "../../lib/metrics.ts";

/**
 * Wait and run time for both ways a queue is worked here: pg-boss's `work()`
 * and the pool (jobPool.ts). Both fetch with `includeMetadata: true`, which is
 * what carries the two timestamps below.
 *
 * WAIT is `startedOn − startAfter`, both written by Postgres, so no clock but
 * the database's is involved. `startAfter` and not `createdOn`: a reminder
 * enqueued for tomorrow, or a retry backing off, was not waiting while it was
 * not yet due. What remains is the backlog — a fan-out queued behind other
 * work, or no worker at all.
 */
export function observeJobWait(queue: string, job: Partial<PgBoss.JobWithMetadata<unknown>>): void {
  if (!job.startedOn || !job.startAfter) return;
  const ms = new Date(job.startedOn).getTime() - new Date(job.startAfter).getTime();
  jobWait.observe({ queue }, Math.max(0, ms) / 1000);
}

/** The handler's own time, `completed` or `failed` (a throw or the pool's timeout). */
export async function timeJob<T>(queue: string, run: () => Promise<T>): Promise<T> {
  const t0 = performance.now();
  let outcome = "failed";
  try {
    const result = await run();
    outcome = "completed";
    return result;
  } finally {
    jobDuration.observe({ queue, outcome }, (performance.now() - t0) / 1000);
  }
}

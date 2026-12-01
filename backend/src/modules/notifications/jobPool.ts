import type PgBoss from "pg-boss";
import { reportError } from "../../sentry.ts";
import { observeJobWait, timeJob } from "./job-metrics.ts";

/**
 * A QUEUE WORKED IN A POOL, EACH JOB SETTLED ON ITS OWN — OSO-945, OSO-948.
 *
 * pg-boss's own `work()` fetches a batch, waits for all of it, then completes
 * or fails the batch as one. So a throw re-runs the jobs that had succeeded, a
 * shutdown or crash re-runs the ones already done, and one hung job holds back
 * the next fetch. For pushes and mail each of those is a duplicate in somebody's
 * pocket or inbox, or a stalled queue.
 *
 * So those queues are worked here, on pg-boss's public fetch/complete/fail:
 * up to `concurrency` jobs in flight, the pool refilled once half of it is
 * free, and every job completed or failed by itself. A job whose complete() or
 * fail() does not reach the database stays `active` and pg-boss retries it
 * once it expires — it is never marked done in someone else's batch.
 *
 * A job still running after `timeoutMs` is failed and its slot freed. Like
 * `work()`'s own limit, that stops the waiting, not the job.
 */
export interface PoolOptions {
  /** Jobs in flight at once. 1 is a serial queue. */
  concurrency: number;
  /** How long an empty queue waits before it is polled again. */
  idleMs: number;
  /**
   * Well under the job's expiry (15 min), so the pool gives up on a job
   * before pg-boss's supervisor expires it and hands it out again.
   */
  timeoutMs: number;
  /**
   * Fetch only while THIS queue has nothing waiting or running: its jobs come
   * first (OSO-1450, the Bunny migration yields to members' transcodes). Read
   * live (`getQueueStats`) before every fetch; a job already running is not
   * interrupted.
   */
  yieldsTo?: string;
  /**
   * Jobs with the same key run one after another, in fetch order (pg-boss's
   * `priority desc, created_on`); different keys still run side by side. The
   * mail queue keys by recipient: a person who asks for a second login code
   * must get the mails in the order they were sent, because the newer code
   * cancels the older and "the mail on top of the inbox is the one that
   * works" (login-codes.ts). The job's timeout starts when it runs, not while
   * it waits for the one ahead of it.
   */
  serializeBy?: (data: Record<string, unknown>) => string | undefined;
}

/**
 * A FAILED JOB GOES TO SENTRY ON ITS LAST ATTEMPT, the one after which
 * pg-boss dead-letters it (OSO-1266). The earlier attempts are logged and
 * retried (`retryDelay: 30` with backoff: about 31 s, 33 s, 36 s apart): a
 * mail that failed on a DNS blip and went out on the retry is not an issue
 * (THETA-APP-12, 2026-10-29). Something broken for good still reports, about
 * 100 s later, and now as exactly what it is: a job that will not run again.
 *
 * The one thing it misses: a last attempt that never returns. pg-boss expires
 * a hung job, and a worker that dies mid-job never reaches this, so a job that
 * threw three times and then hung or crashed is silent. Expiry was never
 * reported; before this, the three throws were.
 */
export function reportJobFailure(
  queue: string,
  job: Pick<PgBoss.JobWithMetadata, "id" | "retryCount" | "retryLimit">,
  err: unknown,
): void {
  if (job.retryCount >= job.retryLimit) {
    reportError(err, { where: `job:${queue}` });
  } else {
    console.warn(
      `[theta-jobs] ${queue} job ${job.id} failed on attempt ${job.retryCount + 1} of ${job.retryLimit + 1}, retrying:`,
      err,
    );
  }
}

export interface JobPool {
  /** Stop fetching now, and wait up to `waitMs` for the jobs in flight. */
  stop(waitMs: number): Promise<void>;
}

export function startJobPool(
  boss: Pick<PgBoss, "fetch" | "complete" | "fail" | "getQueueStats">,
  queue: string,
  handler: (data: Record<string, unknown>) => Promise<unknown>,
  { concurrency, idleMs, timeoutMs, yieldsTo, serializeBy }: PoolOptions,
): JobPool {
  const running = new Set<Promise<void>>();
  /** The last job started per `serializeBy` key; the next one waits for it. */
  const tails = new Map<string, Promise<void>>();
  const refillAt = Math.ceil(concurrency / 2);
  let stopping = false;
  let wake = () => {};

  const settle = async (write: () => Promise<unknown>) => {
    try {
      await write();
    } catch (err) {
      reportError(err, { where: `job:${queue}:settle` });
    }
  };

  const run = async (job: PgBoss.JobWithMetadata<Record<string, unknown>>) => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    observeJobWait(queue, job);
    try {
      await timeJob(queue, () =>
        Promise.race([
          handler(job.data ?? {}),
          new Promise((_, reject) => {
            timer = setTimeout(
              () => reject(new Error(`${queue} job still running after ${timeoutMs} ms`)),
              timeoutMs,
            );
          }),
        ]),
      );
    } catch (err) {
      /**
       * THE ONLY PLACE A FAILED JOB IS VISIBLE. pg-boss retries and then
       * dead-letters the job — in the database, silently. Nothing polls that
       * table, so "no push ever arrives" has no symptom until somebody says so
       * weeks later. Reported on its last attempt: see `reportJobFailure`.
       */
      reportJobFailure(queue, job, err);
      await settle(() =>
        boss.fail(queue, job.id, err instanceof Error ? err : { message: String(err) }),
      );
      return;
    } finally {
      clearTimeout(timer);
    }
    await settle(() => boss.complete(queue, job.id));
  };

  const yielding = async (): Promise<boolean> => {
    if (!yieldsTo) return false;
    const first = await boss.getQueueStats(yieldsTo);
    return first.queuedCount + first.activeCount > 0;
  };

  const loop = (async () => {
    while (!stopping) {
      let fetched = 0;
      if (concurrency - running.size >= refillAt) {
        try {
          const jobs = (await yielding())
            ? []
            : await boss.fetch<Record<string, unknown>>(queue, {
                batchSize: concurrency - running.size,
                includeMetadata: true, // startAfter/startedOn for theta_job_wait_seconds
              });
          fetched = jobs.length;
          // pg-boss SELECTs in `priority desc, created_on` order but hands the
          // batch back from `UPDATE … RETURNING`, which keeps no order. Put it
          // back, so `serializeBy` chains a recipient's mails oldest first.
          jobs.sort(
            (a, b) =>
              b.priority - a.priority ||
              a.createdOn.getTime() - b.createdOn.getTime() ||
              (a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
          );
          for (const job of jobs) {
            const key = serializeBy?.(job.data ?? {});
            const ahead = key != null ? tails.get(key) : undefined;
            // `run` never rejects (it settles the job itself), so the chain
            // cannot break on a failed job.
            const work = ahead ? ahead.then(() => run(job)) : run(job);
            if (key != null) tails.set(key, work);
            const done: Promise<void> = work.finally(() => {
              if (key != null && tails.get(key) === work) tails.delete(key);
              running.delete(done);
              wake();
            });
            running.add(done);
          }
        } catch (err) {
          reportError(err, { where: `job:${queue}:fetch` });
        }
      }
      // While jobs are coming and there is room, fetch again at once.
      if (fetched > 0 && concurrency - running.size >= refillAt) continue;
      // Otherwise until a job ends, or the queue may have filled.
      await new Promise<void>((resolve) => {
        const timer = setTimeout(resolve, idleMs);
        wake = () => {
          clearTimeout(timer);
          resolve();
        };
      });
    }
  })();

  return {
    async stop(waitMs) {
      stopping = true;
      wake();
      await loop;
      // What is still running after `waitMs` stays `active`, and pg-boss
      // retries it on expiry.
      let timer: ReturnType<typeof setTimeout> | undefined;
      await Promise.race([
        Promise.allSettled(running),
        new Promise((r) => (timer = setTimeout(r, waitMs))),
      ]);
      clearTimeout(timer);
    },
  };
}

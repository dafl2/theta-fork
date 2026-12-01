import { randomUUID } from "node:crypto";
import type PgBoss from "pg-boss";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { config, resetConfig } from "../src/config.ts";
import { ANONYMOUS, withData } from "../src/data/context.ts";
import { withSystemData } from "../src/data/notifications.ts";
import { db } from "../src/db/client.ts";
import { runPgBossSql } from "../src/db/pgboss-tx.ts";
import {
  enqueueInTx,
  jobQueue,
  QUEUES,
  RecordingQueue,
  setJobQueue,
  UnconfiguredQueue,
  type QueueName,
} from "../src/modules/notifications/queue.ts";
import {
  startNotificationJobs,
  stopNotificationJobs,
} from "../src/modules/notifications/worker.ts";
import { reportError } from "../src/sentry.ts";
import { admin } from "./factories.ts";

vi.mock("../src/sentry.ts", () => ({
  reportError: vi.fn(),
  startErrorTracking: () => false,
  stopErrorTracking: async () => {},
}));
const reported = vi.mocked(reportError);

/**
 * OSO-1616 #10: A JOB WRITTEN BY THE TRANSACTION IT BELONGS TO.
 *
 * Against the real queue, booted the way the web process boots it
 * (`work: false`: declare the queues, consume nothing), so the grant to the
 * request role is the one a deploy makes and not one the test wrote.
 *
 * `withData` is a request's transaction: the unprivileged role, RLS on.
 * `withSystemData` is a job's: the owner. Both must be able to enqueue.
 */

let boss: PgBoss;
/** pg-boss's schema as this process is configured, never a name written here. */
const schema = config().PGBOSS_SCHEMA;
const jobTable = admin(`${schema}.job_common`);
const jobTableSql = sql.raw(`${schema}.job_common`);

interface JobRow {
  name: string;
  data: unknown;
  state: string;
  priority: number;
  retry_limit: number;
  singleton_key: string | null;
  starts_in: number;
}

const jobs = (queue: QueueName) =>
  admin<JobRow[]>`
    SELECT name, data, state::text, priority, retry_limit, singleton_key,
           extract(epoch FROM start_after - now())::float8 AS starts_in
      FROM ${jobTable} WHERE name = ${queue} ORDER BY created_on`;

class Rollback extends Error {}

beforeAll(async () => {
  boss = await startNotificationJobs({ work: false });
}, 60_000);

beforeEach(async () => {
  await admin`DELETE FROM ${jobTable}`;
  reported.mockClear();
});

afterAll(async () => {
  await stopNotificationJobs();
}, 60_000);

describe("enqueueInTx in a request's transaction", () => {
  it("runs as the unprivileged role, which the test database keeps apart from the owner", async () => {
    const [request, system] = await Promise.all([
      withData(ANONYMOUS, (ctx) => ctx.tx.execute<{ who: string; su: string }>(
        sql`SELECT current_user AS who, current_setting('is_superuser') AS su`,
      )),
      withSystemData((ctx) => ctx.tx.execute<{ who: string }>(sql`SELECT current_user AS who`)),
    ]);
    expect(request[0]).toEqual({ who: new URL(process.env.DATABASE_URL!).username, su: "off" });
    expect(system[0]!.who).not.toBe(request[0]!.who);
  });

  it("a rolled-back transaction leaves no job", async () => {
    await expect(
      withData(ANONYMOUS, async (ctx) => {
        expect(await enqueueInTx(ctx, QUEUES.mail, { to: "a@theta.test" })).toBe(true);
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect(await jobs(QUEUES.mail)).toEqual([]);
  });

  it("a committed one leaves exactly one, with the payload and the options as sent", async () => {
    const data = {
      to: "søren@theta.test",
      subject: `It's "quoted" \\ and $1 and 🎉`,
      nested: { ids: [1, 2, 3], none: null, at: new Date("2026-11-25T10:00:00.000Z") },
    };
    await withData(ANONYMOUS, (ctx) =>
      enqueueInTx(ctx, QUEUES.mail, data, { startAfterSeconds: 60, priority: 5, retryLimit: 1 }),
    );

    const rows = await jobs(QUEUES.mail);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.data).toEqual(JSON.parse(JSON.stringify(data)));
    expect(rows[0]).toMatchObject({ state: "created", priority: 5, retry_limit: 1 });
    // From the transaction's start, so a little under the 60 by the time it is read.
    expect(rows[0]!.starts_in).toBeGreaterThan(50);
    expect(rows[0]!.starts_in).toBeLessThanOrEqual(60);
  });

  it("is not there for a worker until the commit", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let enqueued!: () => void;
    const sent = new Promise<void>((resolve) => (enqueued = resolve));

    const open = withData(ANONYMOUS, async (ctx) => {
      await enqueueInTx(ctx, QUEUES.mail, { n: 1 });
      enqueued();
      await held;
    });
    await Promise.race([sent, open]);
    expect(await boss.fetch(QUEUES.mail)).toEqual([]);

    release();
    await open;
    const fetched = await boss.fetch<{ n: number }>(QUEUES.mail);
    expect(fetched.map((job) => job.data)).toEqual([{ n: 1 }]);
  });

  it("cannot read, change or delete a job, nor write one that is already started", async () => {
    await withData(ANONYMOUS, (ctx) => enqueueInTx(ctx, QUEUES.mail, { token: "secret" }));
    for (const statement of [
      sql`SELECT data FROM ${jobTableSql}`,
      sql`UPDATE ${jobTableSql} SET data = '{}'`,
      sql`DELETE FROM ${jobTableSql}`,
      // A job that claims to be running or done already: the lifecycle columns are not its to write.
      sql`INSERT INTO ${jobTableSql} (name, data, state) VALUES (${QUEUES.mail}, '{}', 'active')`,
      sql`INSERT INTO ${jobTableSql} (name, data, retry_count) VALUES (${QUEUES.mail}, '{}', 99)`,
      sql`INSERT INTO ${jobTableSql} (name, data, output) VALUES (${QUEUES.mail}, '{}', '{}')`,
    ]) {
      await expect(withData(ANONYMOUS, (ctx) => ctx.tx.execute(statement))).rejects.toMatchObject({
        cause: { code: "42501" },
      });
    }
    expect(await jobs(QUEUES.mail)).toHaveLength(1);
  });

  /**
   * WHAT THE GRANT DOES LET IT DO, pinned so nobody reads the test above as
   * more than it is: a new job, with a payload of its choosing, on a real queue.
   */
  it("can forge a new job on an existing queue, and only on an existing one", async () => {
    await withData(ANONYMOUS, (ctx) =>
      ctx.tx.execute(
        sql`INSERT INTO ${jobTableSql} (name, data, priority) VALUES (${QUEUES.mail}, '{"forged":true}', 99)`,
      ),
    );
    expect(await jobs(QUEUES.mail)).toMatchObject([{ data: { forged: true }, state: "created" }]);
    await expect(
      withData(ANONYMOUS, (ctx) =>
        ctx.tx.execute(sql`INSERT INTO ${jobTableSql} (name, data) VALUES ('theta.no-such-queue', '{}')`),
      ),
    ).rejects.toSatisfy(
      // The foreign key to the queue list; raised by the statement or by the commit.
      (error) => ((error as { code?: string }).code ?? (error as { cause?: { code?: string } }).cause?.code) === "23503",
    );
  });

  it("refuses an unknown queue before it sends anything, so the transaction lives", async () => {
    const answer = await withData(ANONYMOUS, async (ctx) => {
      await expect(enqueueInTx(ctx, "theta.no-such-queue" as QueueName, {})).rejects.toThrow(
        "Queue theta.no-such-queue does not exist",
      );
      return ctx.tx.execute<{ one: number }>(sql`SELECT 1 AS one`);
    });
    expect(answer[0]).toEqual({ one: 1 });
  });
});

describe("enqueueInTx inside a savepoint", () => {
  it("goes with the savepoint, and with the transaction around it", async () => {
    await withData(ANONYMOUS, async (ctx) => {
      await ctx.tx.transaction((sp) => enqueueInTx({ ...ctx, tx: sp }, QUEUES.mail, { n: 1 }));
      await expect(
        ctx.tx.transaction(async (sp) => {
          await enqueueInTx({ ...ctx, tx: sp }, QUEUES.mail, { n: 2 });
          throw new Rollback();
        }),
      ).rejects.toBeInstanceOf(Rollback);
    });
    expect((await jobs(QUEUES.mail)).map((row) => row.data)).toEqual([{ n: 1 }]);

    await expect(
      withData(ANONYMOUS, async (ctx) => {
        await ctx.tx.transaction((sp) => enqueueInTx({ ...ctx, tx: sp }, QUEUES.mail, { n: 3 }));
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect(await jobs(QUEUES.mail)).toHaveLength(1);
  });
});

describe("the statement runner", () => {
  it("refuses the pool, which would run pg-boss's INSERT outside any transaction", async () => {
    await expect(runPgBossSql(db as never, "SELECT 1")).rejects.toThrow("not a transaction");
  });
});

describe("enqueueInTx in a job's transaction", () => {
  it("commits with it and rolls back with it", async () => {
    await withSystemData((ctx) => enqueueInTx(ctx, QUEUES.push, { notificationId: 1 }));
    await expect(
      withSystemData(async (ctx) => {
        await enqueueInTx(ctx, QUEUES.push, { notificationId: 2 });
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect((await jobs(QUEUES.push)).map((row) => row.data)).toEqual([{ notificationId: 1 }]);
  });
});

describe("singletonKey on that path", () => {
  // The one queue declared `exclusive`: one queued or running job per key.
  const queue = QUEUES.bunnyMigration;

  it("drops the second send of a key, in the same transaction and in a later one", async () => {
    const first = await withData(ANONYMOUS, async (ctx) => [
      await enqueueInTx(ctx, queue, { n: 1 }, { singletonKey: "k" }),
      await enqueueInTx(ctx, queue, { n: 2 }, { singletonKey: "k" }),
      await enqueueInTx(ctx, queue, { n: 3 }, { singletonKey: "other" }),
    ]);
    expect(first).toEqual([true, false, true]);
    expect(
      await withData(ANONYMOUS, (ctx) => enqueueInTx(ctx, queue, { n: 4 }, { singletonKey: "k" })),
    ).toBe(false);
    // Both carry the transaction's start as `created_on`, so their order is not kept.
    const kept = (await jobs(queue)).map((row) => (row.data as { n: number }).n);
    expect(kept.sort()).toEqual([1, 3]);
  });

  it("a key freed by a rollback can be sent again", async () => {
    await expect(
      withData(ANONYMOUS, async (ctx) => {
        await enqueueInTx(ctx, queue, { n: 1 }, { singletonKey: "k" });
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect(
      await withData(ANONYMOUS, (ctx) => enqueueInTx(ctx, queue, { n: 2 }, { singletonKey: "k" })),
    ).toBe(true);
  });

  it("waits for another open transaction holding the key, then is dropped", async () => {
    let release!: () => void;
    const held = new Promise<void>((resolve) => (release = resolve));
    let enqueued!: () => void;
    const sent = new Promise<void>((resolve) => (enqueued = resolve));

    const holder = withData(ANONYMOUS, async (ctx) => {
      await enqueueInTx(ctx, queue, { n: 1 }, { singletonKey: "k" });
      enqueued();
      await held;
    });
    await Promise.race([sent, holder]);

    let settled: boolean | void | "waiting" = "waiting";
    const second = withData(ANONYMOUS, (ctx) =>
      enqueueInTx(ctx, queue, { n: 2 }, { singletonKey: "k" }),
    ).then((result) => (settled = result));
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(settled).toBe("waiting");

    release();
    await holder;
    expect(await second).toBe(false);
    expect((await jobs(queue)).map((row) => row.data)).toEqual([{ n: 1 }]);
  });

  it("debounces: the second send of a window moves to the next, the third is dropped", async () => {
    const results = await withData(ANONYMOUS, async (ctx) => {
      const send = () =>
        enqueueInTx(ctx, QUEUES.badgeSync, {}, { singletonKey: "badge-1", debounceSeconds: 600 });
      return [await send(), await send(), await send()];
    });
    expect(results).toEqual([true, true, false]);
    expect(await jobs(QUEUES.badgeSync)).toHaveLength(2);
  });
});

describe("a queue that is not pg-boss", () => {
  it("is sent to once the transaction has committed, and not at all if it rolls back", async () => {
    const real = jobQueue();
    const recorder = new RecordingQueue();
    setJobQueue(recorder);
    try {
      await withData(ANONYMOUS, async (ctx) => {
        await enqueueInTx(ctx, QUEUES.mail, { n: 1 }, { priority: 2 });
        expect(recorder.jobs).toEqual([]);
      });
      expect(recorder.jobs).toEqual([{ queue: QUEUES.mail, data: { n: 1 }, options: { priority: 2 } }]);

      await expect(
        withData(ANONYMOUS, async (ctx) => {
          await enqueueInTx(ctx, QUEUES.mail, { n: 2 });
          throw new Rollback();
        }),
      ).rejects.toBeInstanceOf(Rollback);
      expect(recorder.for(QUEUES.mail)).toEqual([{ n: 1 }]);
    } finally {
      setJobQueue(real);
    }
  });
});

/**
 * A database that booted an earlier build with a table-wide INSERT: the boot
 * takes it back before it grants the columns, or the narrowing does nothing.
 */
describe("a table-wide INSERT granted earlier", () => {
  beforeAll(async () => {
    await stopNotificationJobs();
    await admin.unsafe(
      `GRANT INSERT ON ${schema}.job_common TO ${new URL(process.env.DATABASE_URL!).username}`,
    );
    boss = await startNotificationJobs({ work: false });
  }, 60_000);

  it("is gone after the boot: a job that claims to be running is refused", async () => {
    await expect(
      withData(ANONYMOUS, (ctx) =>
        ctx.tx.execute(
          sql`INSERT INTO ${jobTableSql} (name, data, state) VALUES (${QUEUES.mail}, '{}', 'active')`,
        ),
      ),
    ).rejects.toMatchObject({ cause: { code: "42501" } });
    expect(await withData(ANONYMOUS, (ctx) => enqueueInTx(ctx, QUEUES.mail, { n: 1 }))).toBe(true);
  });
});

describe("no queue configured", () => {
  it("drops the job, reports it once per queue, and the transaction commits", async () => {
    const real = jobQueue();
    setJobQueue(new UnconfiguredQueue());
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    try {
      const done = await withData(ANONYMOUS, async (ctx) => {
        await enqueueInTx(ctx, QUEUES.mail, { n: 1 });
        await enqueueInTx(ctx, QUEUES.mail, { n: 2 });
        await enqueueInTx(ctx, QUEUES.push, { n: 3 });
        return "committed";
      });
      expect(done).toBe("committed");
      expect(reported.mock.calls.map(([error]) => (error as Error).message)).toEqual([
        "theta.mail: enqueueInTx with no queue configured; the job is dropped",
        "theta.push: enqueueInTx with no queue configured; the job is dropped",
      ]);
      expect(await jobs(QUEUES.mail)).toEqual([]);
    } finally {
      warn.mockRestore();
      setJobQueue(real);
    }
  });
});

/**
 * THE GRANT DID NOT LAND. Staged the way it happens: pg-boss connects as a
 * role that may use its tables but does not own them, so its GRANT is a
 * warning and changes nothing. Last in the file, because it reboots the queue.
 */
describe("when the request role could not be granted the insert", () => {
  const notOwner = `theta_boss_not_owner_${process.pid}`;
  const ownerUrl = process.env.DATABASE_ADMIN_URL!;
  const requestRoleName = new URL(process.env.DATABASE_URL!).username;
  let atBoot: { error: unknown; where: string }[] = [];

  beforeAll(async () => {
    await stopNotificationJobs();
    // A LOGIN role on a cluster other databases share: nobody else gets to know its password.
    const password = randomUUID();
    await admin.unsafe(`
      DROP ROLE IF EXISTS ${notOwner};
      CREATE ROLE ${notOwner} LOGIN PASSWORD '${password}';
      GRANT ALL ON SCHEMA ${schema} TO ${notOwner};
      GRANT ALL ON ALL TABLES IN SCHEMA ${schema} TO ${notOwner};
      GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${schema} TO ${notOwner};
      REVOKE ALL ON ALL TABLES IN SCHEMA ${schema} FROM ${requestRoleName};
      REVOKE ALL ON SCHEMA ${schema} FROM ${requestRoleName};`);
    const url = new URL(ownerUrl);
    url.username = notOwner;
    url.password = password;
    reported.mockClear();
    process.env.DATABASE_ADMIN_URL = url.toString();
    resetConfig();
    try {
      // The boot reads the URL once; pg-boss keeps its own pool from here on.
      boss = await startNotificationJobs({ work: false });
    } finally {
      process.env.DATABASE_ADMIN_URL = ownerUrl;
      resetConfig();
    }
    atBoot = reported.mock.calls.map(([error, context]) => ({ error, where: context.where }));
  }, 60_000);

  afterAll(async () => {
    try {
      await stopNotificationJobs();
    } finally {
      await admin.unsafe(`DROP OWNED BY ${notOwner}; DROP ROLE ${notOwner};`);
    }
    // The owner's boot puts the grant back, for the file's own `afterAll`.
    boss = await startNotificationJobs({ work: false });
  }, 60_000);

  it("says so at boot", () => {
    const grant = atBoot.filter((report) => report.where === "pg-boss:grant");
    expect(grant).toHaveLength(1);
    expect((grant[0]!.error as Error).message).toContain(`"${requestRoleName}" cannot enqueue`);
  });

  it("and the request role really has no insert, so the sends below are the fallback", async () => {
    const [row] = await admin<{ may: boolean }[]>`
      SELECT has_column_privilege(${requestRoleName}, ${`${schema}.job_common`}, 'data', 'INSERT') AS may`;
    expect(row!.may).toBe(false);
  });

  it("enqueueInTx sends after the commit, and the caller's transaction commits", async () => {
    const during = await withData(ANONYMOUS, async (ctx) => {
      await enqueueInTx(ctx, QUEUES.mail, { n: 1 });
      // Nothing was sent on this transaction: it is not aborted, and there is no job yet.
      await ctx.tx.execute(sql`SELECT 1`);
      return (await jobs(QUEUES.mail)).length;
    });
    expect(during).toBe(0);
    expect((await jobs(QUEUES.mail)).map((row) => row.data)).toEqual([{ n: 1 }]);
  });

  it("and sends nothing for a transaction that rolls back", async () => {
    await expect(
      withData(ANONYMOUS, async (ctx) => {
        await enqueueInTx(ctx, QUEUES.mail, { n: 2 });
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect(await jobs(QUEUES.mail)).toEqual([]);
  });

  /**
   * A savepoint has no after-commit list, so "after the commit" cannot be
   * kept there. Sending at once would leave a job behind a rollback.
   */
  it("inside a savepoint it refuses, before any statement, and leaves no job", async () => {
    await expect(
      withData(ANONYMOUS, async (ctx) => {
        await ctx.tx.transaction(async (sp) => {
          await expect(enqueueInTx({ ...ctx, tx: sp }, QUEUES.mail, { n: 3 })).rejects.toThrow(
            "cannot be kept for a savepoint",
          );
          // The savepoint and the transaction are both still usable.
          await sp.execute(sql`SELECT 1`);
        });
        await ctx.tx.execute(sql`SELECT 1`);
        throw new Rollback();
      }),
    ).rejects.toBeInstanceOf(Rollback);
    expect(await jobs(QUEUES.mail)).toEqual([]);
  });
});

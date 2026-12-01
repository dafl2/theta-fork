import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { snapshotDailyStats } from "../src/data/daily-stats.ts";
import { closeSystemData, withSystemData } from "../src/data/notifications.ts";
import { resetNotificationsConfig } from "../src/modules/notifications/config.ts";
import { runDailyStatsJob } from "../src/modules/notifications/jobs.ts";
import { admin, closeFactories, createGroup, createPost, createUser } from "./factories.ts";

/**
 * `daily_stats` (drizzle/0159): one row of platform-wide COUNTS per
 * Copenhagen day, for the Slack stats bot. Spec:
 * theta-internal/plans/superpowers/specs/2026-11-27-slack-stats-bot-design.md.
 *
 * The suite truncates every table before this file, so "every user" is the
 * users this file makes.
 */

interface Row {
  day: string;
  users_total: number;
  active_7d: number | null;
  active_30d: number | null;
  active_90d: number | null;
  signups: number;
  posts: number;
  comments: number;
  events: number;
  groups_total: number;
  groups_new: number;
}

const today = async (): Promise<string> => {
  const [r] = await admin<{ d: string }[]>`SELECT current_date::text AS d`;
  return r!.d;
};

const rowFor = async (day: string): Promise<Row | undefined> => {
  const rows = await admin<Row[]>`
    SELECT day::text AS day, users_total, active_7d, active_30d, active_90d,
           signups, posts, comments, events, groups_total, groups_new
      FROM stats.daily_stats WHERE day = ${day}::date`;
  return rows[0];
};

let day: string;

beforeAll(async () => {
  day = await today();

  const recent = await createUser({ name: "Nylig Person" });
  const old = await createUser({ name: "Gammel Person" });
  const bot = await createUser({ name: "Gruppe Bot", isBot: true });
  const reviewer = await createUser({ name: "John Doe" });
  await admin`UPDATE users SET review_account = true WHERE id = ${reviewer.id}`;
  await admin`UPDATE users SET last_seen_at = now() - interval '3 days' WHERE id = ${recent.id}`;
  await admin`UPDATE users SET last_seen_at = now() - interval '40 days' WHERE id = ${old.id}`;
  await admin`UPDATE users SET last_seen_at = now() WHERE id IN (${bot.id}, ${reviewer.id})`;
  // A soft-deleted person is not a user any more.
  await createUser({ name: "Slettet Person", deletedAt: new Date() });

  const group = await createGroup({ name: "Statistikgruppen" });
  const post = await createPost({ groupId: group.id, authorId: recent.id, bodyRaw: "Hej" });
  await createPost({ groupId: group.id, authorId: recent.id, bodyRaw: "Svar", parentId: post });
  await createPost({ groupId: group.id, authorId: bot.id, bodyRaw: "Bot-opslag" });
  await createPost({ groupId: group.id, authorId: reviewer.id, bodyRaw: "Review-opslag" });

});

afterAll(async () => {
  await closeSystemData();
  await closeFactories();
});

describe("daily_stats snapshot", () => {
  it("counts humans only", async () => {
    await withSystemData((ctx) => snapshotDailyStats(ctx, day));
    const row = await rowFor(day);
    expect(row).toMatchObject({
      users_total: 2,
      signups: 2,
      active_7d: 1,
      active_30d: 1,
      active_90d: 2,
      groups_total: 1,
      groups_new: 1,
    });
  });

  it("excludes content by bots and review accounts", async () => {
    await withSystemData((ctx) => snapshotDailyStats(ctx, day));
    expect(await rowFor(day)).toMatchObject({ posts: 1, comments: 1, events: 0 });
  });

  it("is an idempotent upsert", async () => {
    await withSystemData((ctx) => snapshotDailyStats(ctx, day));
    await createUser({ name: "Sen Tilmelding" });
    await withSystemData((ctx) => snapshotDailyStats(ctx, day));
    const rows = await admin`SELECT 1 FROM stats.daily_stats WHERE day = ${day}::date`;
    expect(rows).toHaveLength(1);
    expect((await rowFor(day))?.users_total).toBe(3);
  });

  it("never counts somebody as active on a day before they signed up", async () => {
    // Signed up and seen today; the snapshot is for yesterday.
    await createUser({ name: "Ny I Dag" });
    const yesterday = (await admin<{ d: string }[]>`SELECT (current_date - 1)::text AS d`)[0]!.d;
    await withSystemData((ctx) => snapshotDailyStats(ctx, yesterday));
    const row = await rowFor(yesterday);
    expect(row?.users_total).toBe(0);
    expect(row).toMatchObject({ active_7d: 0, active_30d: 0, active_90d: 0 });
  });

  it("cuts days at Copenhagen midnight, whatever the session time zone", async () => {
    // 23:30 UTC on 15 January is 00:30 on the 16th in Copenhagen.
    const [author] = await admin<{ id: number }[]>`
      SELECT id FROM users WHERE deleted_at IS NULL AND NOT is_bot AND NOT review_account LIMIT 1`;
    const [g] = await admin<{ id: number }[]>`SELECT id FROM groups LIMIT 1`;
    await admin`
      INSERT INTO posts (container_type, container_id, group_id, author_id, body_raw, body_html, published_at, created_at)
      VALUES ('group', ${g!.id}, ${g!.id}, ${author!.id}, 'midnat', '<p>midnat</p>', now(), '2026-01-15T23:30:00Z')`;
    await admin.begin(async (tx) => {
      await tx`SET LOCAL timezone = 'UTC'`;
      await tx`SELECT app_snapshot_daily_stats('2026-01-15', false)`;
      await tx`SELECT app_snapshot_daily_stats('2026-01-16', false)`;
    });
    expect((await rowFor("2026-01-15"))?.posts).toBe(0);
    expect((await rowFor("2026-01-16"))?.posts).toBe(1);
  });

  it("leaves active counts NULL on a backfilled day", async () => {
    await admin`SELECT app_snapshot_daily_stats(${day}::date - 2, false)`;
    const row = await rowFor(
      (await admin<{ d: string }[]>`SELECT (${day}::date - 2)::text AS d`)[0]!.d,
    );
    expect(row).toMatchObject({
      active_7d: null,
      active_30d: null,
      active_90d: null,
      signups: 0,
      users_total: 0,
    });
  });

  it("lets theta_stats_reader read daily_stats and nothing else", async () => {
    const n = await admin.begin(async (tx) => {
      await tx`SET LOCAL ROLE theta_stats_reader`;
      const rows = await tx<{ n: number }[]>`SELECT count(*)::int AS n FROM stats.daily_stats`;
      return rows[0]?.n;
    });
    expect(n).toBeGreaterThan(0);
    await expect(
      admin.begin(async (tx) => {
        await tx`SET LOCAL ROLE theta_stats_reader`;
        await tx`SELECT 1 FROM public.users LIMIT 1`;
      }),
    ).rejects.toThrow(/permission denied for schema public/);
  });

  it("cannot reach a single function in public, SECURITY DEFINER or not", async () => {
    const [r] = await admin<{ usage: boolean }[]>`
      SELECT has_schema_privilege('theta_stats_reader', 'public', 'USAGE') AS usage`;
    // EXECUTE alone is not enough to call a function: USAGE on its schema is
    // required too, and that is what the reader does not have.
    expect(r?.usage).toBe(false);
    await expect(
      admin.begin(async (tx) => {
        await tx`SET LOCAL ROLE theta_stats_reader`;
        await tx`SELECT public.app_rebuild_effective_memberships()`;
      }),
    ).rejects.toThrow(/permission denied for schema public/);
  });

  it("gives theta_app no access to daily_stats", async () => {
    await expect(
      admin.begin(async (tx) => {
        await tx`SET LOCAL ROLE theta_app`;
        await tx`DELETE FROM stats.daily_stats`;
      }),
    ).rejects.toThrow(/permission denied for (schema stats|table daily_stats)/);
  });
});

describe("the nightly daily-stats job", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    resetNotificationsConfig();
  });

  it("snapshots YESTERDAY in Copenhagen", async () => {
    // 00:30 CEST on 2026-03-30, the night after the spring DST switch.
    const result = await runDailyStatsJob(new Date("2026-03-29T22:30:00Z"));
    expect(result).toEqual({ day: "2026-03-29" });
    expect(await rowFor("2026-03-29")).toBeDefined();
  });

  it("pings the heartbeat once after a successful snapshot", async () => {
    vi.stubEnv("THETA_DAILY_STATS_HEARTBEAT_URL", "https://kuma.example.test/api/push/abc");
    resetNotificationsConfig();
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    await runDailyStatsJob(new Date("2026-11-27T23:05:00Z"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String((fetchMock.mock.calls[0] as unknown[])[0])).toBe(
      "https://kuma.example.test/api/push/abc",
    );
  });

  it("does not ping the heartbeat when the job fails", async () => {
    vi.stubEnv("THETA_DAILY_STATS_HEARTBEAT_URL", "https://kuma.example.test/api/push/abc");
    resetNotificationsConfig();
    const fetchMock = vi.fn(async () => new Response("ok"));
    vi.stubGlobal("fetch", fetchMock);
    await expect(runDailyStatsJob(new Date("not a date"))).rejects.toThrow();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("does not fail the job when the heartbeat is down", async () => {
    vi.stubEnv("THETA_DAILY_STATS_HEARTBEAT_URL", "https://kuma.example.test/api/push/abc");
    resetNotificationsConfig();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("ECONNREFUSED"); }));
    await expect(runDailyStatsJob(new Date("2026-11-27T23:05:00Z"))).resolves.toEqual({
      day: "2026-11-27",
    });
  });
});

import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { seriesOffsets, shiftDays } from "../src/modules/events/series.ts";
import { renderNotification } from "../src/modules/notifications/render.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * EVENT SERIES — OSO-1283
 *
 * "Gentag … indtil …" makes separate events sharing a series id, at the same
 * Copenhagen wall-clock time; one card and one notification for the series;
 * the group's upcoming list shows the next date with `laterCount`; an edit or
 * cancel with `?scope=following` reaches every later date.
 */

const CPH = (at: Date) =>
  at.toLocaleString("da-DK", { timeZone: "Europe/Copenhagen", weekday: "long", hour: "2-digit", minute: "2-digit" });

describe("the series dates", () => {
  it("keeps 17:00 across the switch to winter time", () => {
    // Tuesday 20 Oct 2026, 17:00 summer time (15:00Z); 27 Oct is winter time.
    const start = new Date("2026-10-20T15:00:00Z");
    expect(seriesOffsets(start, "weekly", "2026-11-03")).toEqual([0, 7, 14]);
    expect(shiftDays(start, 7).toISOString()).toBe("2026-10-27T16:00:00.000Z");
    expect(CPH(shiftDays(start, 14))).toBe(CPH(start));
  });

  it("is every 2nd and 3rd week, and stops at 52", () => {
    const start = new Date("2026-11-03T16:00:00Z");
    expect(seriesOffsets(start, "biweekly", "2026-12-01")).toEqual([0, 14, 28]);
    expect(seriesOffsets(start, "triweekly", "2026-12-15")).toEqual([0, 21, 42]);
    expect(seriesOffsets(start, "weekly", "2027-11-30")).toHaveLength(52);
  });

  it("is monthly on the same weekday position, skipping a month without it", () => {
    // 2nd Tuesday: 10 Nov 2026, 8 Dec, 12 Jan 2027.
    const second = new Date("2026-11-10T16:00:00Z");
    const days = seriesOffsets(second, "monthly", "2027-01-31").map((d) => shiftDays(second, d).toISOString().slice(0, 10));
    expect(days).toEqual(["2026-11-10", "2026-12-08", "2027-01-12"]);
    // 5th Tuesday: 29 Dec 2026; January 2027 has none, March 2027 does (30th).
    const fifth = new Date("2026-12-29T16:00:00Z");
    const fifths = seriesOffsets(fifth, "monthly", "2027-03-31").map((d) => shiftDays(fifth, d).toISOString().slice(0, 10));
    expect(fifths).toEqual(["2026-12-29", "2027-03-30"]);
  });

  it("announces itself with its weekday and time", () => {
    const rendered = renderNotification({
      notificationId: 1,
      notificationType: 1007,
      rootPostId: null,
      postId: null,
      group: null,
      actorName: null,
      otherActorCount: 0,
      otherActorNames: [],
      data: { display_name: "Tali", event_title: "Tirsdagstumling", event_id: 1, series_repeat: "weekly", starts_at: "2031-09-02T15:00:00Z" },
    });
    expect(rendered.text).toBe("Tali oprettede serien «Tirsdagstumling», hver tirsdag kl. 17.00");
  });
});

let app: FastifyInstance;
let creator: SeededUser;
let member: SeededUser;
/** Platform staff in the group: RLS lets staff read every event, the explicit predicate must not. */
let staff: SeededUser;
let g: SeededGroup;
/** The creator's other group, which the member is not in. */
let other: SeededGroup;
const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const send = (method: "POST" | "PATCH" | "PUT" | "DELETE" | "GET", url: string, user: SeededUser, payload?: object) =>
  app.inject({
    method,
    url,
    headers: { ...CLIENT, cookie: cookies[user.id]!, "idempotency-key": randomUUID() },
    ...(payload === undefined ? {} : { payload }),
  });

interface Ev {
  id: number;
  title: string;
  startsAt: string;
  series: { id: number; repeat: string; lastStartsAt: string; laterCount: number } | null;
}

/** A weekly series of four Tuesdays at 17:00, starting 2 Sep 2031. */
async function createSeries(title: string): Promise<{ first: Ev; ids: number[] }> {
  const res = await send("POST", "/api/v1/events", creator, {
    title,
    startsAt: "2031-09-02T15:00:00Z",
    endsAt: "2031-09-02T17:00:00Z",
    groupIds: [g.id],
    repeat: { every: "weekly", until: "2031-09-23" },
  });
  expect(res.statusCode).toBe(201);
  const first = res.json().data as Ev;
  const rows = await admin<{ id: string }[]>`
    SELECT id FROM events WHERE series_id = ${first.id} AND deleted_at IS NULL ORDER BY starts_at`;
  return { first, ids: rows.map((r) => Number(r.id)) };
}

const read = async (id: number) => (await send("GET", `/api/v1/events/${id}`, member)).json().data as Ev;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  creator = await createUser({ name: "Tali" });
  member = await createUser({ name: "Medlem" });
  g = await createGroup({ privacyLevel: "private_group", slug: uniq("cirkus") });
  other = await createGroup({ privacyLevel: "private_group", slug: uniq("andet") });
  staff = await createUser({ name: "Staff", admin: true });
  for (const user of [creator, member, staff]) {
    await createMembership(user.id, g.id);
    cookies[user.id] = await signIn(user.id);
  }
  await createMembership(creator.id, other.id);
  // The member asked to hear about new events in the group.
  await admin`
    INSERT INTO group_notification_overrides (user_id, group_id, muted, events_override)
    VALUES (${member.id}, ${g.id}, false, true)`;
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("a series of events (OSO-1283)", () => {
  it("makes one event per date, with one card and one notification", async () => {
    const { first, ids } = await createSeries(uniq("tumling"));
    expect(ids).toHaveLength(4);
    expect(ids[0]).toBe(first.id);
    expect(first.series).toMatchObject({ id: first.id, repeat: "weekly", laterCount: 3, lastStartsAt: "2031-09-23T15:00:00.000Z" });

    const cards = await admin<{ event_id: string; body_raw: string }[]>`
      SELECT event_id, body_raw FROM posts WHERE event_id IN ${admin(ids)} AND deleted_at IS NULL`;
    expect(cards.map((c) => Number(c.event_id))).toEqual([first.id]);
    expect(cards[0]!.body_raw).toContain("Ny serie");

    const told = await admin<{ event_id: string }[]>`
      SELECT data->>'event_id' AS event_id FROM notifications
       WHERE user_id = ${member.id} AND notification_type = 1007 AND (data->>'event_id')::bigint IN ${admin(ids)}`;
    expect(told.map((r) => Number(r.event_id))).toEqual([first.id]);
  });

  it("shows the group's upcoming list the next date only, with how many follow", async () => {
    const { first, ids } = await createSeries(uniq("liste"));
    const res = await send("GET", `/api/v1/events?group=${g.slug}&limit=100`, member);
    const listed = (res.json().data as Ev[]).filter((e) => ids.includes(e.id));
    expect(listed.map((e) => e.id)).toEqual([first.id]);
    expect(listed[0]!.series!.laterCount).toBe(3);
    // A window (the calendar) still shows every date.
    const cal = await send("GET", `/api/v1/events?group=${g.slug}&from=2031-09-01T00:00:00Z&to=2031-10-01T00:00:00Z&limit=100`, member);
    expect((cal.json().data as Ev[]).filter((e) => ids.includes(e.id))).toHaveLength(4);
  });

  it("lists a series once in your own events too, by the next date you answered (OSO-1490)", async () => {
    const { first, ids } = await createSeries(uniq("mine"));
    for (const id of [ids[1], ids[2]]) {
      expect((await send("PUT", `/api/v1/events/${id}/rsvp`, member, { status: "going" })).statusCode).toBe(200);
    }
    const mine = async (user: SeededUser, query = "") =>
      ((await send("GET", `/api/v1/events?attending=me&limit=100${query}`, user)).json().data as Ev[]).filter((e) =>
        ids.includes(e.id),
      );
    const counts = (rows: Ev[]) => rows.map((e) => [e.id, e.series!.laterCount]);
    // The creator is on every date; the member counts only the dates they answered.
    expect(counts(await mine(creator))).toEqual([[first.id, 3]]);
    const row = await mine(member);
    expect(counts(row)).toEqual([[ids[1], 1]]);
    // ...but the series still runs to its own last date: the event page is seeded from this row (review round 1).
    expect(row[0]!.series!.lastStartsAt).toBe("2031-09-23T15:00:00.000Z");
    // A window still shows every date answered.
    expect(counts(await mine(member, "&from=2031-09-01T00:00:00Z&to=2031-10-01T00:00:00Z"))).toEqual([
      [ids[1], 1],
      [ids[2], 0],
    ]);
  });

  it("refuses an end date more than a year ahead, or one that leaves a single date", async () => {
    for (const until of ["2032-09-10", "2031-09-05"]) {
      const res = await send("POST", "/api/v1/events", creator, {
        title: "for lang",
        startsAt: "2031-09-02T15:00:00Z",
        groupIds: [g.id],
        repeat: { every: "weekly", until },
      });
      expect(res.statusCode, until).toBe(422);
    }
  });

  it("edits this date and every later one with scope=following, the time on each own date", async () => {
    const { ids } = await createSeries(uniq("ret"));
    const res = await send("PATCH", `/api/v1/events/${ids[1]}?scope=following`, creator, {
      title: "Tumling kl. 18",
      startsAt: "2031-09-09T16:00:00Z",
      endsAt: "2031-09-09T18:00:00Z",
    });
    expect(res.statusCode).toBe(200);
    // The answer is read after every date moved (review round 1).
    expect(res.json().data.series).toMatchObject({ laterCount: 2, lastStartsAt: "2031-09-23T16:00:00.000Z" });
    const [a, b, c, d] = await Promise.all(ids.map(read));
    expect(a!.title).not.toBe("Tumling kl. 18");
    expect(a!.startsAt).toBe("2031-09-02T15:00:00.000Z");
    expect([b, c, d].map((e) => e!.title)).toEqual(["Tumling kl. 18", "Tumling kl. 18", "Tumling kl. 18"]);
    expect([b, c, d].map((e) => e!.startsAt)).toEqual([
      "2031-09-09T16:00:00.000Z",
      "2031-09-16T16:00:00.000Z",
      "2031-09-23T16:00:00.000Z",
    ]);

    // Without a scope, only the one.
    await send("PATCH", `/api/v1/events/${ids[2]}`, creator, { title: "Kun denne" });
    expect((await read(ids[3]!)).title).toBe("Tumling kl. 18");
  });

  it("cancels this date and every later one with scope=following", async () => {
    const { ids } = await createSeries(uniq("aflys"));
    expect((await send("DELETE", `/api/v1/events/${ids[2]}?scope=following`, creator)).statusCode).toBe(204);
    expect((await send("GET", `/api/v1/events/${ids[2]}`, member)).statusCode).toBe(404);
    expect((await send("GET", `/api/v1/events/${ids[3]}`, member)).statusCode).toBe(404);
    const first = await read(ids[0]!);
    expect(first.series).toMatchObject({ laterCount: 1, lastStartsAt: "2031-09-09T15:00:00.000Z" });
  });

  /** The group's upcoming list, as `user` sees it: the series' dates on it, with `laterCount`. */
  const listed = async (group: SeededGroup, user: SeededUser, ids: number[]) =>
    ((await send("GET", `/api/v1/events?group=${group.slug}&limit=100`, user)).json().data as Ev[])
      .filter((e) => ids.includes(e.id))
      .map((e) => [e.id, e.series!.laterCount]);

  it("lists a series' next date in each group by the dates in that group the viewer may see (review round 1)", async () => {
    // Date 1 alone moved to the other group: the first group still lists date
    // 2, also to the creator, who sees date 1 in the other group.
    const one = await createSeries(uniq("flyt-en"));
    expect((await send("PATCH", `/api/v1/events/${one.ids[0]}`, creator, { groupIds: [other.id] })).statusCode).toBe(200);
    expect(await listed(g, creator, one.ids)).toEqual([[one.ids[1], 2]]);
    expect(await listed(g, member, one.ids)).toEqual([[one.ids[1], 2]]);
    expect(await listed(other, creator, one.ids)).toEqual([[one.ids[0], 0]]);

    // Dates 2-4 moved there: each group lists its own first date.
    const rest = await createSeries(uniq("flyt-resten"));
    const moved = await send("PATCH", `/api/v1/events/${rest.ids[1]}?scope=following`, creator, { groupIds: [other.id] });
    expect(moved.statusCode).toBe(200);
    expect(await listed(g, creator, rest.ids)).toEqual([[rest.ids[0], 0]]);
    expect(await listed(other, creator, rest.ids)).toEqual([[rest.ids[1], 2]]);
    // Nor can staff see the moved dates: date 1 is the series' last to them.
    const seen = (await send("GET", `/api/v1/events/${rest.ids[0]}`, staff)).json().data as Ev;
    expect(seen.series).toMatchObject({ laterCount: 0, lastStartsAt: "2031-09-02T15:00:00.000Z" });
    expect(await listed(g, staff, rest.ids)).toEqual([[rest.ids[0], 0]]);
  });

  it("tells someone on every date once, for an edit or a cancel of them all (review round 1)", async () => {
    const { ids } = await createSeries(uniq("en-gang"));
    for (const id of ids) {
      expect((await send("PUT", `/api/v1/events/${id}/rsvp`, member, { status: "going" })).statusCode).toBe(200);
    }
    const told = async (type: number) =>
      (
        await admin<{ event_id: string }[]>`
          SELECT data->>'event_id' AS event_id FROM notifications
           WHERE user_id = ${member.id} AND notification_type = ${type}
             AND (data->>'event_id')::bigint IN ${admin(ids)}`
      ).map((r) => Number(r.event_id));
    expect((await send("PATCH", `/api/v1/events/${ids[1]}?scope=following`, creator, { title: "Ny titel" })).statusCode).toBe(200);
    expect(await told(1009)).toEqual([ids[1]]);
    expect((await send("DELETE", `/api/v1/events/${ids[1]}?scope=following`, creator)).statusCode).toBe(204);
    expect(await told(1010)).toEqual([ids[1]]);
    // And told from which date the series is cancelled, not that it all is.
    const bell = (await send("GET", "/api/v1/notifications", member)).json().data as { notificationType: string; text: string }[];
    expect(bell.find((n) => n.notificationType === "event_cancelled")?.text).toMatch(/» er aflyst fra 9\. september 2031$/);
  });

  it("says a lone cancelled date is cancelled, with no from-date", async () => {
    const { ids } = await createSeries(uniq("en-dato"));
    expect((await send("PUT", `/api/v1/events/${ids[3]}/rsvp`, member, { status: "going" })).statusCode).toBe(200);
    // The last date with scope=following is one date: nothing to say "fra" about.
    expect((await send("DELETE", `/api/v1/events/${ids[3]}?scope=following`, creator)).statusCode).toBe(204);
    const bell = (await send("GET", "/api/v1/notifications", member)).json().data as { notificationType: string; text: string; href: string }[];
    expect(bell.find((n) => n.notificationType === "event_cancelled" && n.text.includes("en-dato"))?.text).toMatch(/» er blevet aflyst$/);
  });

  it("moves the series' card and its notification's link to the next date when date 1 is deleted (review round 1)", async () => {
    const { ids } = await createSeries(uniq("flyt-kort"));
    expect((await send("DELETE", `/api/v1/events/${ids[0]}`, creator)).statusCode).toBe(204);
    const cards = await admin<{ event_id: string; body_raw: string }[]>`
      SELECT event_id, body_raw FROM posts WHERE event_id IN ${admin(ids)} AND deleted_at IS NULL`;
    expect(cards.map((c) => Number(c.event_id))).toEqual([ids[1]]);
    expect(cards[0]!.body_raw).toContain("Hver uge, første gang tirsdag den 9. september 2031");

    const bell = (await send("GET", "/api/v1/notifications", member)).json().data as { notificationType: string; href: string }[];
    expect(bell.filter((n) => n.notificationType === "event_created").map((n) => n.href)).toContain(`/begivenheder/${ids[1]}`);
    expect(bell.map((n) => n.href)).not.toContain(`/begivenheder/${ids[0]}`);
  });

  it("answers 404 for a deleted date, with or without scope=following (review round 1)", async () => {
    const { ids } = await createSeries(uniq("slettet"));
    expect((await send("DELETE", `/api/v1/events/${ids[0]}`, creator)).statusCode).toBe(204);
    expect((await send("PATCH", `/api/v1/events/${ids[0]}?scope=following`, creator, { title: "x" })).statusCode).toBe(404);
    expect((await send("DELETE", `/api/v1/events/${ids[0]}?scope=following`, creator)).statusCode).toBe(404);
    expect((await read(ids[1]!)).series).toMatchObject({ laterCount: 2 });
  });
});

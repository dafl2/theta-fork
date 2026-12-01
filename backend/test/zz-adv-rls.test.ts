/**
 * ADVERSARIAL RE-PROBE — F-2, F-3, F-8.
 * These were reported OPEN by the integrator. This file is the probe that
 * decides, by running, not by reading.
 */
import type { FastifyInstance } from "fastify";
import postgres from "postgres";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  uniq,
} from "./factories.ts";
import { api, signIn } from "./groups-factories.ts";

let app: FastifyInstance;
/** The UNPRIVILEGED role — the one a request actually runs as. */
const appDb = postgres(process.env.DATABASE_URL!, { max: 2, prepare: false, onnotice: () => {} });

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});
afterAll(async () => {
  await app?.close();
  await appDb.end();
  await closeFactories();
});

/**
 * A join request is the one moment a total outsider makes the server read
 * something they may not see themselves: the group's admin list. It used to
 * run inside the applicant's transaction against `memberships`, so RLS handed
 * it an empty list and a private group's admins were never told anybody had
 * applied. See src/data/producers.ts#groupAdminIds and drizzle/0013.
 *
 * Every case below applies by PUT: D10(b) makes the viewer's membership a
 * SINGLETON at a fixed address, so joining is a PUT on it rather than a POST
 * to a `/join` action.
 */
describe("F-2: a join request to a non-public group must notify its admins", () => {
  for (const privacy of ["public_group", "private_group"] as const) {
    it(`notifies the group admin — ${privacy}`, async () => {
      const owner = await createUser();
      const applicant = await createUser();
      const group = await createGroup({ privacyLevel: privacy });
      await createMembership(owner.id, group.id, { role: "admin" });
      // requires_approval so a public group also produces an application.
      await admin`UPDATE groups SET requires_approval = true WHERE id = ${group.id}`;

      const cookie = await signIn(applicant.id);
      const res = await api(app, {
        method: "PUT",
        url: `/api/v1/groups/${group.id}/membership`,
        cookie,
        payload: {},
      });
      expect(res.statusCode, `join ${privacy}: ${res.body}`).toBe(201);

      const notifs = await admin<{ n: number }[]>`
        SELECT count(*)::int AS n FROM notifications
         WHERE user_id = ${owner.id} AND group_id = ${group.id}`;
      expect(notifs[0]!.n, `admin notified for ${privacy}`).toBe(1);
    });
  }

  it("notifies EVERY active admin, and only the admins", async () => {
    const admin1 = await createUser();
    const admin2 = await createUser();
    const moderator = await createUser();
    const member = await createUser();
    const applicant = await createUser();
    const group = await createGroup({ privacyLevel: "private_group" });
    await createMembership(admin1.id, group.id, { role: "admin" });
    await createMembership(admin2.id, group.id, { role: "admin" });
    await createMembership(moderator.id, group.id, { role: "moderator" });
    await createMembership(member.id, group.id, { role: "member" });

    const cookie = await signIn(applicant.id);
    const res = await api(app, {
      method: "PUT",
      url: `/api/v1/groups/${group.id}/membership`,
      cookie,
      payload: {},
    });
    expect(res.statusCode, res.body).toBe(201);

    const rows = await admin<{ user_id: string }[]>`
      SELECT user_id FROM notifications WHERE group_id = ${group.id} ORDER BY user_id`;
    expect(rows.map((r) => Number(r.user_id))).toEqual(
      [admin1.id, admin2.id].sort((a, b) => a - b),
    );
  });

  /**
   * FLIPPED ON PURPOSE BY OSO-932. This was "a secret group does not accept a
   * join request at all" — a 404 indistinguishable from a missing group,
   * because an application would have disclosed a group that was then secret.
   * A Skjult group's page opens for anybody with the link and applying is
   * what that page is for, exactly as for a private group: the application
   * is PENDING, grants nothing, and notifies the admins.
   */
  it("accepts a join request to a SKJULT group as PENDING and notifies its admin", async () => {
    const owner = await createUser();
    const applicant = await createUser();
    const group = await createGroup({ privacyLevel: "secret_group" });
    await createMembership(owner.id, group.id, { role: "admin" });

    const cookie = await signIn(applicant.id);
    const res = await api(app, {
      method: "PUT",
      url: `/api/v1/groups/${group.id}/membership`,
      cookie,
      payload: {},
    });
    expect(res.statusCode, res.body).toBe(201);
    expect((res.json() as { data: { status: string } }).data.status).toBe("pending");

    const notifs = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM notifications
       WHERE user_id = ${owner.id} AND group_id = ${group.id}`;
    expect(notifs[0]!.n).toBe(1);
  });
});

describe("F-3: member_count for a private group seen by a non-member", () => {
  it("reports the real count, not 0", async () => {
    const stranger = await createUser();
    const group = await createGroup({ privacyLevel: "private_group" });
    for (let i = 0; i < 5; i += 1) {
      const m = await createUser();
      await createMembership(m.id, group.id);
    }
    const cookie = await signIn(stranger.id);
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/groups/${group.id}`,
      headers: { cookie },
    });
    // §1.9: a PRIVATE group's SHELL is readable — that is the whole point of
    // the count being honest in it.
    expect(res.statusCode).toBe(200);
    expect(res.json().data.memberCount).toBe(5);
  });

  /**
   * The names are deliberately the WRONG way round alphabetically. `largest`
   * falls back to `ORDER BY name` on a tie, so a "BIG"/"SMALL" pair passes this
   * test whether the counts are real or both zero — which is how it stayed
   * green through the whole of F-3.
   */
  it("orders sort=largest by real size", async () => {
    const stranger = await createUser();
    // One marker in both names so `search=` puts them on the same page
    // whatever else the run has created.
    const marker = uniq("f3sort");
    const big = await createGroup({
      privacyLevel: "private_group",
      name: `ZZ-big-${marker}`,
    });
    const small = await createGroup({
      privacyLevel: "private_group",
      name: `AA-small-${marker}`,
    });
    for (let i = 0; i < 7; i += 1) {
      const m = await createUser();
      await createMembership(m.id, big.id);
    }
    const m = await createUser();
    await createMembership(m.id, small.id);

    const cookie = await signIn(stranger.id);
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/groups?sort=largest&q=${marker}`,
      headers: { cookie },
    });
    expect(res.statusCode, res.body).toBe(200);
    const ids = res.json().data.map((g: { id: number }) => g.id);
    expect(ids.indexOf(big.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(small.id)).toBeGreaterThanOrEqual(0);
    expect(ids.indexOf(big.id)).toBeLessThan(ids.indexOf(small.id));
  });

  /**
   * FLIPPED ON PURPOSE BY OSO-932 (drizzle/0080). `member_count` refused to
   * say anything about a secret group to a non-member, because it was a group
   * they could not know existed. A Skjult group's shell shows its member count
   * to anybody with the link, like a private group's — so the function now
   * answers the real number to everybody. Asked directly, through the
   * unprivileged connection.
   */
  it("answers the real count for a SKJULT group, to a stranger and to anonymous", async () => {
    const stranger = await createUser();
    const insider = await createUser();
    const secret = await createGroup({ privacyLevel: "secret_group" });
    for (let i = 0; i < 3; i += 1) {
      const m = await createUser();
      await createMembership(m.id, secret.id);
    }
    await createMembership(insider.id, secret.id);

    const countAs = async (viewer: number | null): Promise<number> =>
      appDb.begin(async (tx) => {
        await tx`SELECT set_config('app.user_id', ${viewer == null ? "" : String(viewer)}, true)`;
        const rows = await tx<{ n: number }[]>`
          SELECT app_group_member_count(${secret.id})::int AS n`;
        return rows[0]!.n;
      });

    expect(await countAs(null)).toBe(4);
    expect(await countAs(stranger.id)).toBe(4);
    expect(await countAs(insider.id)).toBe(4);
  });
});

describe("F-8: an anonymous (NULL) viewer must not be able to write memberships", () => {
  it("cannot INSERT an arbitrary membership", async () => {
    const victim = await createUser();
    const group = await createGroup({ privacyLevel: "secret_group" });
    let inserted = 0;
    await appDb.begin(async (tx) => {
      await tx`SELECT set_config('app.user_id', '', true)`;
      const rows = await tx`
        INSERT INTO memberships (user_id, group_id, status, role)
        VALUES (${victim.id}, ${group.id}, 'active', 'admin')
        RETURNING id`;
      inserted = rows.length;
    }).catch(() => { inserted = -1; });
    expect(inserted, "anonymous INSERT into memberships").toBe(-1);
  });

  it("cannot UPDATE somebody else's membership to admin", async () => {
    const victim = await createUser();
    const group = await createGroup({ privacyLevel: "private_group" });
    await createMembership(victim.id, group.id, { role: "member" });
    await appDb.begin(async (tx) => {
      await tx`SELECT set_config('app.user_id', '', true)`;
      await tx`UPDATE memberships SET role = 'admin'
                WHERE user_id = ${victim.id} AND group_id = ${group.id}`;
    }).catch(() => {});
    const rows = await admin<{ role: string }[]>`
      SELECT role FROM memberships WHERE user_id = ${victim.id} AND group_id = ${group.id}`;
    expect(rows[0]!.role, "role after anonymous UPDATE").toBe("member");
  });
});

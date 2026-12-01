import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { ANONYMOUS, groupsRepo, withData } from "../src/data/index.ts";
import { admin, closeFactories, createGroup, createMembership, createUser, uniq } from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * OSO-1342: `GET /groups/near`, the "Nærmest" sort. "Nær dig" is pinned groups
 * by real distance; "I dit område" is area-only groups whose area contains the
 * origin, smallest area first.
 */

let app: FastifyInstance;
const CLIENT = { "x-theta-client": "theta-test/1.0" };
/** Aarhus Rådhus: postnummer:8000, kommune:0751, region:1082. */
const AARHUS = { lat: 56.1527, lng: 10.2039 };

type NearBody = {
  origin: { point: { lat: number; lng: number }; approximate: boolean } | null;
  near: { group: { id: number }; distanceM: number }[];
  inYourArea: { id: number }[];
};

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await closeFactories();
});

/** Metres north of Aarhus Rådhus, as a lat. */
const northOf = (m: number) => ({ lat: AARHUS.lat + m / 111_195, lng: AARHUS.lng });

async function group(opts: { area?: string | null; point?: { lat: number; lng: number }; privacy?: "public_group" | "secret_group" } = {}) {
  const g = await createGroup({ privacyLevel: opts.privacy ?? "public_group", slug: uniq("near") });
  await admin`UPDATE groups SET base_location = ${opts.area ?? null},
    location_lat = ${opts.point?.lat ?? null}, location_lng = ${opts.point?.lng ?? null} WHERE id = ${g.id}`;
  return g;
}

async function near(query: string, cookie?: string): Promise<{ status: number; body: NearBody }> {
  const res = await app.inject({
    method: "GET",
    url: `/api/v1/groups/near${query}`,
    headers: { ...CLIENT, ...(cookie ? { cookie } : {}) },
  });
  return { status: res.statusCode, body: res.json().data };
}
const Q = `?lat=${AARHUS.lat}&lng=${AARHUS.lng}`;

describe("GET /groups/near", () => {
  it("orders pinned groups by real distance, within 1 % of the true value", async () => {
    const far = await group({ point: northOf(40_000) });
    const close = await group({ point: northOf(300) });
    const mid = await group({ point: northOf(2_000) });
    const { status, body } = await near(Q);
    expect(status).toBe(200);
    const mine = body.near.filter((n) => [far.id, close.id, mid.id].includes(n.group.id));
    expect(mine.map((n) => n.group.id)).toEqual([close.id, mid.id, far.id]);
    [300, 2_000, 40_000].forEach((m, i) => expect(Math.abs(mine[i]!.distanceM - m) / m).toBeLessThan(0.01));
    expect(body.origin).toEqual({ point: AARHUS, approximate: false });
  });

  it("lists area-only groups smallest area first, skipping areas that do not contain the origin", async () => {
    // A distinctive name sort inside no tier: one group per token.
    const land = await group({ area: "land:dk" });
    const region = await group({ area: "region:1082" });
    const kommune = await group({ area: "kommune:0751" });
    const post = await group({ area: "postnummer:8000" });
    const elsewhere = await group({ area: "kommune:0101" });
    const { body } = await near(Q);
    const ids = body.inYourArea.map((g) => g.id);
    const ours = [post.id, kommune.id, region.id, land.id];
    expect(ids.filter((id) => [...ours, elsewhere.id].includes(id))).toEqual(ours);
  });

  it("keeps a pinned group in near only, never in inYourArea", async () => {
    const g = await group({ area: "kommune:0751", point: northOf(500) });
    const { body } = await near(Q);
    expect(body.near.map((n) => n.group.id)).toContain(g.id);
    expect(body.inYourArea.map((x) => x.id)).not.toContain(g.id);
  });

  it("shows a Skjult pinned group to a member only", async () => {
    const g = await group({ point: northOf(100), privacy: "secret_group" });
    const member = await createUser({ name: "Skjult-medlem" });
    await createMembership(member.id, g.id);
    const outsider = await createUser({ name: "Udenforstaaende" });
    const asMember = await near(Q, await signIn(member.id));
    const asOutsider = await near(Q, await signIn(outsider.id));
    expect(asMember.body.near.map((n) => n.group.id)).toContain(g.id);
    expect(asOutsider.body.near.map((n) => n.group.id)).not.toContain(g.id);
    expect((await near(Q)).body.near.map((n) => n.group.id)).not.toContain(g.id);
  });

  describe("without coordinates", () => {
    async function userWith(area: string | null) {
      const u = await createUser({ name: "Profil" });
      if (area) await admin`INSERT INTO user_profiles (user_id, base_location) VALUES (${u.id}, ${area})
        ON CONFLICT (user_id) DO UPDATE SET base_location = excluded.base_location`;
      return signIn(u.id);
    }

    it("gives anonymous nothing", async () => {
      expect((await near("")).body).toEqual({ origin: null, near: [], inYourArea: [] });
    });

    it("gives a land:dk profile nothing", async () => {
      expect((await near("", await userWith("land:dk"))).body.origin).toBeNull();
    });

    it("uses the profile area's centre, approximately, and only areas at least as large", async () => {
      const post = await group({ area: "postnummer:8000" });
      const kommune = await group({ area: "kommune:0751" });
      const region = await group({ area: "region:1082" });
      const { body } = await near("", await userWith("region:1082"));
      expect(body.origin?.approximate).toBe(true);
      const ids = body.inYourArea.map((g) => g.id);
      expect(ids).toContain(region.id);
      expect(ids).not.toContain(post.id);
      expect(ids).not.toContain(kommune.id);
    });
  });

  it("422s a lat without a lng", async () => {
    const res = await app.inject({ method: "GET", url: "/api/v1/groups/near?lat=56.1", headers: CLIENT });
    expect(res.statusCode).toBe(422);
  });

  it("treats empty lat/lng as absent, not as (0,0)", async () => {
    const res = await near("?lat=&lng=");
    expect(res.status).toBe(200);
    expect(res.body.origin).toBeNull();
  });

  it("never logs the position", async () => {
    const lines: string[] = [];
    const logged = await buildServer({ logStream: { write: (l: string) => void lines.push(l) } as never });
    await logged.ready();
    await logged.inject({ method: "GET", url: `/api/v1/groups/near${Q}`, headers: CLIENT });
    await logged.close();
    expect(lines.some((l) => l.includes("/groups/near"))).toBe(true);
    expect(lines.filter((l) => l.includes("56.1527") || l.includes("lat="))).toEqual([]);
  });

  describe("excludeGroupId", () => {
    it("drops that group from both lists", async () => {
      const pinned = await group({ point: northOf(10) });
      const areaOnly = await group({ area: "postnummer:8000" });
      const out = await withData(ANONYMOUS, async (ctx) => ({
        near: await groupsRepo.listNearGroups(ctx, { origin: AARHUS, limit: 50, excludeGroupId: pinned.id }),
        area: await groupsRepo.listGroupsInAreas(ctx, { tokens: ["postnummer:8000"], limit: 50, excludeGroupId: areaOnly.id }),
        nearAll: await groupsRepo.listNearGroups(ctx, { origin: AARHUS, limit: 50 }),
        areaAll: await groupsRepo.listGroupsInAreas(ctx, { tokens: ["postnummer:8000"], limit: 50 }),
      }));
      expect(out.nearAll.map((r) => r.id)).toContain(pinned.id);
      expect(out.near.map((r) => r.id)).not.toContain(pinned.id);
      expect(out.areaAll).toContain(areaOnly.id);
      expect(out.area).not.toContain(areaOnly.id);
    });
  });
});

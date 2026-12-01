import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { forgetGroupLocationFacets } from "../src/modules/groups/location-facet-cache.ts";
import { admin, closeFactories, createGroup, createMembership, createUser, uniq } from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * OSO-1342: `GET /group-points` (pinned groups as map markers) and the
 * facet's `?hasPoint=false` (the area-only groups, per place).
 */

let app: FastifyInstance;
const CLIENT = { "x-theta-client": "theta-test/1.0" };
const AARHUS = { lat: 56.1527, lng: 10.2039 };

type Row = { id: number; name: string; point: { lat: number; lng: number } };
type Facet = { location: string | null; groupCount: number };

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await closeFactories();
});

async function group(opts: { name?: string; area?: string; point?: { lat: number; lng: number }; privacy?: "public_group" | "secret_group" } = {}) {
  const g = await createGroup({ privacyLevel: opts.privacy ?? "public_group", slug: uniq("gp"), name: opts.name ?? uniq("Punkt") });
  await admin`UPDATE groups SET base_location = ${opts.area ?? null},
    location_lat = ${opts.point?.lat ?? null}, location_lng = ${opts.point?.lng ?? null} WHERE id = ${g.id}`;
  forgetGroupLocationFacets();
  return g;
}

const get = (url: string, cookie?: string) =>
  app.inject({ method: "GET", url: `/api/v1${url}`, headers: { ...CLIENT, ...(cookie ? { cookie } : {}) } });

async function points(query = "", cookie?: string): Promise<Row[]> {
  const res = await get(`/group-points${query}`, cookie);
  expect(res.statusCode).toBe(200);
  return res.json<{ data: Row[] }>().data;
}
async function facet(query: string, cookie?: string): Promise<Facet[]> {
  const res = await get(`/group-locations?limit=100${query}`, cookie);
  expect(res.statusCode).toBe(200);
  return res.json<{ data: Facet[] }>().data;
}
const countAt = (rows: Facet[], token: string) => rows.find((r) => r.location === token)?.groupCount ?? 0;

describe("GET /group-points", () => {
  it("returns pinned groups with their point and the map point's image fields, not area-only ones", async () => {
    const a = await group({ area: "kommune:0751", point: AARHUS });
    const b = await group({ area: "kommune:0751", point: { lat: 56.16, lng: 10.21 } });
    const areaOnly = await group({ area: "kommune:0751" });
    const rows = await points("?limit=100");
    const ids = rows.map((r) => r.id);
    expect(ids).toEqual(expect.arrayContaining([a.id, b.id]));
    expect(ids).not.toContain(areaOnly.id);
    const row = rows.find((r) => r.id === a.id)!;
    expect(row.point).toEqual(AARHUS);
    expect(row).toMatchObject({ slug: String(a.id), imageUrl: null, imageUrl2x: null, cardImageUrl2x: null });
    // Sorted by id ascending.
    expect(ids).toEqual([...ids].sort((x, y) => x - y));
  });

  it("splits one token's groups between the points and the hasPoint=false facet; the plain facet counts all", async () => {
    const token = "kommune:0851";
    await group({ area: token, point: { lat: 57.05, lng: 9.92 } });
    await group({ area: token, point: { lat: 57.06, lng: 9.93 } });
    await group({ area: token });
    const plainFirst = await facet("");
    const withoutPoints = await facet("&hasPoint=false");
    const withPoints = await facet("&hasPoint=true");
    expect(countAt(plainFirst, token)).toBe(3);
    expect(countAt(withoutPoints, token)).toBe(1);
    expect(countAt(withPoints, token)).toBe(2);
    // Warm reads keep the answers apart.
    expect(countAt(await facet(""), token)).toBe(3);
    expect(countAt(await facet("&hasPoint=false"), token)).toBe(1);
    // The facet count equals the drill-down.
    const list = await get(`/groups?location=${token}&hasPoint=false&limit=100`);
    expect(list.statusCode).toBe(200);
    expect(list.json<{ data: unknown[] }>().data).toHaveLength(1);
  });

  it("removing a pin moves the group back into its token's hasPoint=false count at once (cache dropped)", async () => {
    const token = "kommune:0461";
    const owner = await createUser({ name: "Pin-fjerner" });
    const cookie = await signIn(owner.id);
    const g = await group({ area: token, point: { lat: 55.4, lng: 10.4 } });
    await createMembership(owner.id, g.id, { role: "admin" });
    expect(countAt(await facet("&hasPoint=false"), token)).toBe(0); // warm
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/groups/${g.id}`,
      headers: { ...CLIENT, cookie },
      payload: { point: null },
    });
    expect(res.statusCode).toBe(200);
    expect(countAt(await facet("&hasPoint=false"), token)).toBe(1);
  });

  it("?q= returns only the matching pinned group", async () => {
    const needle = uniq("Nålegruppe");
    const hit = await group({ name: needle, area: "kommune:0751", point: AARHUS });
    await group({ area: "kommune:0751", point: AARHUS });
    expect((await points(`?q=${encodeURIComponent(needle)}`)).map((r) => r.id)).toEqual([hit.id]);
  });

  it("?parent= scopes to a parent's sub-groups", async () => {
    const parent = await group();
    const child = await group({ area: "kommune:0751", point: AARHUS });
    await admin`UPDATE groups SET parent_id = ${parent.id} WHERE id = ${child.id}`;
    await group({ area: "kommune:0751", point: AARHUS });
    expect((await points(`?parent=${parent.id}`)).map((r) => r.id)).toEqual([child.id]);
  });

  it("pages by id with a cursor and refuses a cursor from another query", async () => {
    const needle = uniq("Sider");
    const made = [] as number[];
    for (let i = 0; i < 3; i += 1) made.push((await group({ name: `${needle} ${i}`, area: "kommune:0751", point: AARHUS })).id);
    made.sort((x, y) => x - y); // ids are random, the order is ascending id
    const q = `q=${encodeURIComponent(needle)}`;
    const first = await get(`/group-points?${q}&limit=2`);
    const body = first.json<{ data: Row[]; page: { nextCursor: string; hasMore: boolean } }>();
    expect(body.data.map((r) => r.id)).toEqual(made.slice(0, 2));
    expect(body.page.hasMore).toBe(true);
    const second = await get(`/group-points?${q}&limit=2&cursor=${encodeURIComponent(body.page.nextCursor)}`);
    const rest = second.json<{ data: Row[]; page: { hasMore: boolean } }>();
    expect(rest.data.map((r) => r.id)).toEqual(made.slice(2));
    expect(rest.page.hasMore).toBe(false);
    const wrong = await get(`/group-points?q=other&limit=2&cursor=${encodeURIComponent(body.page.nextCursor)}`);
    expect(wrong.statusCode).toBe(400);
  });

  it("rejects a limit above 100", async () => {
    expect((await get("/group-points?limit=101")).statusCode).toBe(400);
  });

  it("keeps a Skjult pinned group from everyone but its members", async () => {
    const g = await group({ area: "kommune:0751", point: AARHUS, privacy: "secret_group" });
    const member = await createUser({ name: "Skjult-punkt" });
    await createMembership(member.id, g.id, { role: "member" });
    const outsider = await createUser({ name: "Udenforstående" });
    expect((await points("?limit=100")).map((r) => r.id)).not.toContain(g.id);
    expect((await points("?limit=100", await signIn(outsider.id))).map((r) => r.id)).not.toContain(g.id);
    expect((await points("?limit=100", await signIn(member.id))).map((r) => r.id)).toContain(g.id);
  });
});

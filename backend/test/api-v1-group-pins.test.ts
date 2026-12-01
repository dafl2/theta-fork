import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { forgetGroupLocationFacets } from "../src/modules/groups/location-facet-cache.ts";
import { admin, closeFactories, createGroup, createMembership, createUser, uniq } from "./factories.ts";
import { seedEvent } from "./events-fixtures.ts";
import { signIn, updateGroupRow } from "./groups-factories.ts";

/**
 * OSO-1342, reworked by OSO-1329's one "Placering" field: a group has an area
 * OR a pin. A pin makes the area its kommune (whatever area is sent beside
 * it); a new area clears the pin; an echoed area changes nothing; clearing
 * the pin keeps its kommune; a pin outside Denmark is refused.
 */

let app: FastifyInstance;
let cookie: string;
let ownerId: number;

const CLIENT = { "x-theta-client": "theta-test/1.0" };
const AARHUS = { lat: 56.1527, lng: 10.2039 };
const KATTEGAT = { lat: 56.5, lng: 11.5 };

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  const owner = await createUser({ name: "Pin-ejer" });
  ownerId = owner.id;
  cookie = await signIn(owner.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

async function groupWith(area: string | null) {
  const g = await createGroup({ privacyLevel: "public_group", slug: uniq("pin") });
  await createMembership(ownerId, g.id, { role: "admin" });
  if (area) await updateGroupRow(g.id, { base_location: area });
  return g;
}

const patch = (id: number, body: unknown) =>
  app.inject({ method: "PATCH", url: `/api/v1/groups/${id}`, headers: { ...CLIENT, cookie }, payload: body as object });

type G = { baseLocation: string | null; point: { lat: number; lng: number } | null };
const data = (res: { json: <T>() => T }) => res.json<{ data: G }>().data;

describe("group pins", () => {
  it("a pin on a group with no area gives it the pin's kommune, rounded to 6 decimals", async () => {
    const g = await groupWith(null);
    const res = await patch(g.id, { point: { lat: 56.15270004, lng: 10.20390004 } });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: "kommune:0751", point: AARHUS });
  });

  it("a pin makes the area its kommune, even inside a larger area", async () => {
    const g = await groupWith("region:1082");
    const res = await patch(g.id, { point: AARHUS });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: "kommune:0751", point: AARHUS });
  });

  it("ignores an area sent beside a pin", async () => {
    const g = await groupWith(null);
    const res = await patch(g.id, { baseLocation: "region:1081", point: AARHUS });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: "kommune:0751", point: AARHUS });
  });

  it("a new area clears the pin", async () => {
    const g = await groupWith(null);
    await patch(g.id, { point: AARHUS });
    const res = await patch(g.id, { baseLocation: "region:1081" });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: "region:1081", point: null });
  });

  it("a new area with point: null, the form's shape, clears the pin", async () => {
    const g = await groupWith(null);
    await patch(g.id, { point: AARHUS });
    const res = await patch(g.id, { baseLocation: "region:1081", point: null });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: "region:1081", point: null });
  });

  it("an unrelated edit that echoes the unchanged area keeps the pin", async () => {
    const g = await groupWith(null);
    await patch(g.id, { point: AARHUS });
    const res = await patch(g.id, { baseLocation: "kommune:0751", description: "Ny beskrivelse" });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: "kommune:0751", point: AARHUS });
  });

  it("clearing the area clears the pin too", async () => {
    const g = await groupWith(null);
    await patch(g.id, { point: AARHUS });
    const res = await patch(g.id, { baseLocation: null });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: null, point: null });
  });

  it("refuses a pin outside Denmark", async () => {
    const g = await groupWith(null);
    const res = await patch(g.id, { point: KATTEGAT });
    expect(res.statusCode).toBe(422);
    const body = res.json<{ error: { code: string; fields: { path: string }[] } }>().error;
    expect(body.code).toBe("pinOutsideDenmark");
    expect(body.fields.map((f) => f.path)).toEqual(["point"]);
  });

  it("refuses a pin outside the bounding box at the schema", async () => {
    const g = await groupWith(null);
    const res = await patch(g.id, { point: { lat: 60, lng: 10 } });
    expect(res.statusCode).toBe(422);
  });

  it("point: null clears the pin and keeps its kommune", async () => {
    const g = await groupWith(null);
    await patch(g.id, { point: AARHUS });
    const res = await patch(g.id, { point: null });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: "kommune:0751", point: null });
  });

  it("POST /groups with a point behaves the same, an area beside it ignored", async () => {
    const res = await app.inject({
      method: "POST",
      url: "/api/v1/groups",
      headers: { ...CLIENT, cookie },
      payload: { name: uniq("Pinnet"), point: AARHUS, baseLocation: "region:1081" },
    });
    expect(res.statusCode).toBe(201);
    expect(data(res)).toMatchObject({ baseLocation: "kommune:0751", point: AARHUS });
  });

  it("a write that only sets a point drops the cached location facets", async () => {
    forgetGroupLocationFacets();
    const g = await groupWith(null);
    type Row = { location: string | null; groupCount: number };
    const read = async () =>
      (await app.inject({ method: "GET", url: "/api/v1/group-locations?limit=100", headers: { cookie } }))
        .json<{ data: Row[] }>().data;
    const count = (rows: Row[], loc: string | null) => rows.find((r) => r.location === loc)?.groupCount ?? 0;

    const before = await read();
    await patch(g.id, { point: AARHUS });
    const after = await read();
    expect(count(after, "kommune:0751")).toBe(count(before, "kommune:0751") + 1);
    expect(count(after, null)).toBe(count(before, null) - 1);
  });

  it("a patch that names neither leaves point and area alone", async () => {
    const g = await groupWith(null);
    await patch(g.id, { point: AARHUS });
    const res = await patch(g.id, { name: uniq("Nyt navn") });
    expect(res.statusCode).toBe(200);
    expect(data(res)).toMatchObject({ baseLocation: "kommune:0751", point: AARHUS });
  });

  it("Postgres refuses a half-set pin, on groups and on events", async () => {
    const g = await groupWith(null);
    await expect(admin.unsafe("UPDATE groups SET location_lat = 56 WHERE id = $1", [g.id])).rejects.toThrow(/groups_location_point/);
    await expect(admin.unsafe("UPDATE groups SET location_lng = 10 WHERE id = $1", [g.id])).rejects.toThrow(/groups_location_point/);
    await expect(
      admin.unsafe("UPDATE groups SET location_lat = 10, location_lng = 10 WHERE id = $1", [g.id]),
    ).rejects.toThrow(/groups_location_point/);
    const ev = await seedEvent({ authorId: ownerId, groupIds: [g.id] });
    await expect(admin.unsafe("UPDATE events SET location_lat = 56 WHERE id = $1", [ev.id])).rejects.toThrow(/events_location_point/);
    await expect(admin.unsafe("UPDATE events SET location_lat = 56, location_lng = 10 WHERE id = $1", [ev.id])).resolves.toBeDefined();
  });
});

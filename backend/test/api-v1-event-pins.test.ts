import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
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
import { seedEvent, seedRsvp } from "./events-fixtures.ts";

/** OSO-1343: an event's pin and street address. */

const CPH = { lat: 55.6761, lng: 12.5683 };
const KATTEGAT = { lat: 56.5, lng: 11.5 };

let app: FastifyInstance;
let creator: SeededUser;
let member: SeededUser;
let stranger: SeededUser;
let pub: SeededGroup;
let priv: SeededGroup;
const cookies: Record<string, string> = {};

const send = (method: "POST" | "PATCH", url: string, user: SeededUser, payload: Record<string, unknown>) =>
  app.inject({
    method,
    url,
    headers: { "x-theta-client": "theta-test/1.0", cookie: cookies[user.id]!, "idempotency-key": randomUUID() },
    payload,
  });

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  creator = await createUser({ name: "Arrangoer" });
  member = await createUser({ name: "Medlem" });
  stranger = await createUser({ name: "Fremmed" });
  pub = await createGroup({ privacyLevel: "public_group", slug: uniq("aaben") });
  priv = await createGroup({ privacyLevel: "private_group", slug: uniq("privat") });
  for (const g of [pub, priv]) {
    await createMembership(creator.id, g.id, { role: "member" });
    await createMembership(member.id, g.id, { role: "member" });
  }
  for (const u of [creator, member, stranger]) cookies[u.id] = await signIn(u.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

const base = () => ({ title: "Fest", startsAt: "2031-09-01T17:00:00Z", groupIds: [pub.id] });

describe("event point and address", () => {
  it("creates with a point and an address and reads both back", async () => {
    const res = await send("POST", "/api/v1/events", creator, {
      ...base(),
      point: { lat: 55.67610049, lng: 12.5683 },
      address: "  Thoravej 29, 2400 København NV ",
    });
    expect(res.statusCode).toBe(201);
    const data = res.json().data;
    expect(data.point).toEqual({ lat: 55.676100, lng: 12.5683 });
    expect(data.address).toBe("Thoravej 29, 2400 København NV");
    const again = await app.inject({ method: "GET", url: `/api/v1/events/${data.id}`, headers: { cookie: cookies[creator.id]! } });
    expect(again.json().data.point).toEqual(data.point);
    expect(again.json().data.address).toBe(data.address);
  });

  it("defaults to null, and an empty address means null", async () => {
    const res = await send("POST", "/api/v1/events", creator, { ...base(), address: "  " });
    expect(res.json().data.point).toBeNull();
    expect(res.json().data.address).toBeNull();
  });

  it("clearing the point keeps the address", async () => {
    const created = await send("POST", "/api/v1/events", creator, { ...base(), point: CPH, address: "Thoravej 29" });
    const id = created.json().data.id;
    const res = await send("PATCH", `/api/v1/events/${id}`, creator, { point: null });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.point).toBeNull();
    expect(res.json().data.address).toBe("Thoravej 29");
  });

  it("refuses a point outside Denmark with 422 pinOutsideDenmark", async () => {
    const ev = await seedEvent({ authorId: creator.id, groupIds: [pub.id] });
    const res = await send("PATCH", `/api/v1/events/${ev.id}`, creator, { point: KATTEGAT });
    expect(res.statusCode).toBe(422);
    const err = res.json().error;
    expect(err.code).toBe("pinOutsideDenmark");
    expect(err.fields.map((f: { path: string }) => f.path)).toEqual(["point"]);
    const created = await send("POST", "/api/v1/events", creator, { ...base(), point: KATTEGAT });
    expect(created.statusCode).toBe(422);
  });

  it("a point or address change wakes attendees as a location change; a rounded-equal point does not", async () => {
    const ev = await seedEvent({ authorId: creator.id, groupIds: [pub.id] });
    await seedRsvp(ev.id, member.id, "going");
    const count = async () =>
      (
        await admin<{ n: number }[]>`
          SELECT count(*)::int AS n FROM notifications
           WHERE user_id = ${member.id} AND notification_type = 1009
             AND (data->>'event_id')::bigint = ${ev.id}`
      )[0]!.n;
    const n0 = await count();
    await send("PATCH", `/api/v1/events/${ev.id}`, creator, { point: CPH });
    expect(await count()).toBe(n0 + 1);
    // Same point after rounding: nothing moved.
    await send("PATCH", `/api/v1/events/${ev.id}`, creator, { point: { lat: CPH.lat + 1e-9, lng: CPH.lng } });
    expect(await count()).toBe(n0 + 1);
    await send("PATCH", `/api/v1/events/${ev.id}`, creator, { address: "Thoravej 29" });
    expect(await count()).toBe(n0 + 2);
    await send("PATCH", `/api/v1/events/${ev.id}`, creator, { address: "Thoravej 29" });
    expect(await count()).toBe(n0 + 2);
  });

  it("a private event's point is not visible to a non-member", async () => {
    const created = await send("POST", "/api/v1/events", creator, {
      ...base(),
      groupIds: [priv.id],
      isPrivate: true,
      point: CPH,
    });
    const id = created.json().data.id;
    const asMember = await app.inject({ method: "GET", url: `/api/v1/events/${id}`, headers: { cookie: cookies[member.id]! } });
    expect(asMember.json().data.point).toEqual(CPH);
    const asStranger = await app.inject({ method: "GET", url: `/api/v1/events/${id}`, headers: { cookie: cookies[stranger.id]! } });
    expect(asStranger.statusCode).toBe(404);
  });
});

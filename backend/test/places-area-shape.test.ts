import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { closeFactories } from "./factories.ts";

/** OSO-1329: `GET /places/areas/{token}/shape`, the outline the "Placering" field draws. */

let app: FastifyInstance;
const CLIENT = { "x-theta-client": "theta-test/1.0" };

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});
afterAll(async () => {
  await app.close();
  await closeFactories();
});

const get = (token: string) =>
  app.inject({ method: "GET", url: `/api/v1/places/areas/${encodeURIComponent(token)}/shape`, headers: CLIENT });

type Shape = { bbox: [[number, number], [number, number]]; polygons: [number, number][][][] };

describe("GET /places/areas/{token}/shape", () => {
  it("answers a kommune's outline as [lat, lng] rings, signed out, with a long cache", async () => {
    const res = await get("kommune:0751");
    expect(res.statusCode).toBe(200);
    expect(res.headers["cache-control"]).toBe("public, max-age=604800");
    const { bbox, polygons } = res.json<{ data: Shape }>().data;
    const [[south, west], [north, east]] = bbox;
    // Aarhus city hall is inside the box, and every vertex is a Danish lat before its lng.
    expect(south).toBeLessThan(56.1527);
    expect(north).toBeGreaterThan(56.1527);
    expect(west).toBeLessThan(10.2039);
    expect(east).toBeGreaterThan(10.2039);
    const vertices = polygons.flat(2);
    expect(vertices.length).toBeGreaterThan(10);
    for (const [lat, lng] of vertices) {
      expect(lat).toBeGreaterThan(54);
      expect(lng).toBeLessThan(16);
    }
  });

  it("is 404 for land:dk, an unknown token and a prototype key", async () => {
    for (const token of ["land:dk", "kommune:9999", "constructor"]) {
      expect((await get(token)).statusCode).toBe(404);
    }
  });

  it("keeps the largest region under 160 kB", async () => {
    const res = await get("region:1083");
    expect(res.statusCode).toBe(200);
    expect(res.body.length).toBeLessThan(160_000);
  });
});

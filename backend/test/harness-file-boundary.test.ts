import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { cachedPublicMedia, rememberPublicMedia } from "../src/modules/media/cache.ts";
import type { UploadRow } from "../src/data/uploads.ts";
import { buildServer } from "../src/server.ts";
import { admin, closeFactories, createGroup } from "./factories.ts";
import { freshDatabase } from "./setup-file.ts";

/**
 * WHAT SURVIVES A TEST FILE BOUNDARY — the caches the database truncate misses
 *
 * The suite runs every file in ONE process (`singleFork`) and truncates every
 * table with `RESTART IDENTITY` between files. Anything the process holds in a
 * module-level cache therefore crosses the boundary into a database that has
 * not only changed but has REUSED THE IDS — so a stale entry is not merely old,
 * it answers for somebody else's row.
 *
 * `src/modules/groups/location-facet-cache.ts` documented a call from "the
 * test harness" that did not exist. MEASURED before the harness gained it:
 * seed 12 public groups at one location, read `GET /group-locations`, truncate,
 * read again — still `[{location: …, groupCount: 12}]`, against a database with
 * no groups at all. Today only one file reads that endpoint, so what kept the
 * suite green was vitest's file ordering.
 *
 * This file asserts the property against `freshDatabase()`, which IS the
 * harness's per-file body (`test/setup-file.ts` registers it as its
 * `beforeAll` and does nothing else), so the test cannot pass by doing the
 * clearing itself.
 */

let app: FastifyInstance;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

const facets = async (): Promise<{ location: string | null; groupCount: number }[]> => {
  const res = await app.inject({
    method: "GET",
    url: "/api/v1/group-locations?limit=100",
  });
  expect(res.statusCode).toBe(200);
  return res.json<{ data: { location: string | null; groupCount: number }[] }>().data;
};

describe("the per-file reset", () => {
  it("drops the group-location facet cache", async () => {
    for (let i = 0; i < 12; i += 1) {
      const group = await createGroup({});
      await admin`UPDATE groups SET base_location = 'kommune:9999' WHERE id = ${group.id}`;
    }

    const before = await facets();
    expect(before.find((row) => row.location === "kommune:9999")?.groupCount).toBe(12);

    await freshDatabase();

    // The database has no groups. Without the cache being dropped, this is
    // still the twelve above — for up to TTL_MS, in whichever file asks next.
    const after = await facets();
    expect(after.find((row) => row.location === "kommune:9999")).toBeUndefined();
  });

  it("drops the public-media verdict, which is keyed on a RESTARTed id", async () => {
    const row = {
      id: 1,
      sha1: "0".repeat(40),
      extension: "png",
      originalFilename: "a.png",
      url: "/uploads/a.png",
      filesize: 1,
      width: 1,
      height: 1,
      userId: null,
      scope: "public",
    } as unknown as UploadRow;

    rememberPublicMedia(row);
    expect(cachedPublicMedia(1)).not.toBeNull();

    await freshDatabase();

    // Upload id 1 in the next file is a different file's upload.
    expect(cachedPublicMedia(1)).toBeNull();
  });
});

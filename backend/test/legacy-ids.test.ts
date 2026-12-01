import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * ADDRESSES FROM BEFORE OSO-883
 *
 * drizzle/0076 rewrote every wire-visible id and kept old -> new in
 * `legacy_ids`. Two things read it: `GET /legacy-ids/{kind}/{old}` (next-app's
 * permanent redirects of old links) and, for a month, the path shim in
 * src/http/legacy-ids.ts. The suite migrates an EMPTY database, so the map is
 * seeded by hand here, the way the migration would have written it.
 */

let app: FastifyInstance;
let owner: SeededUser;
let stranger: SeededUser;
let publicG: SeededGroup;
let secretG: SeededGroup;
let publicPost: number;
const cookies: Record<string, string> = {};

const OLD_PUBLIC_GROUP = 11;
const OLD_SECRET_GROUP = 12;
const OLD_POST = 187;

const get = (url: string, cookie?: string) =>
  app.inject({ method: "GET", url, ...(cookie ? { headers: { cookie } } : {}) });

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  owner = await createUser({ name: "Ejer" });
  stranger = await createUser({ name: "Fremmed" });
  cookies.owner = await signIn(owner.id);
  cookies.stranger = await signIn(stranger.id);

  publicG = await createGroup({ privacyLevel: "public_group", slug: "albumklubben" });
  secretG = await createGroup({ privacyLevel: "secret_group", slug: "loenkammeret" });
  await createMembership(owner.id, publicG.id, { role: "admin" });
  await createMembership(owner.id, secretG.id, { role: "admin" });
  publicPost = await createPost({ groupId: publicG.id, authorId: owner.id, bodyRaw: "Hej" });

  await admin`
    INSERT INTO legacy_ids (entity, old_id, new_id) VALUES
      ('groups', ${OLD_PUBLIC_GROUP}, ${publicG.id}),
      ('groups', ${OLD_SECRET_GROUP}, ${secretG.id}),
      ('posts', ${OLD_POST}, ${publicPost})`;
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("GET /api/v1/legacy-ids/{kind}/{old}", () => {
  it("maps an old post id to the post's id now", async () => {
    const res = await get(`/api/v1/legacy-ids/post/${OLD_POST}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toEqual({ id: publicPost });
  });

  it("maps a group's old slug, and its old number", async () => {
    expect((await get("/api/v1/legacy-ids/group/albumklubben")).json().data).toEqual({
      id: publicG.id,
    });
    expect((await get(`/api/v1/legacy-ids/group/${OLD_PUBLIC_GROUP}`)).json().data).toEqual({
      id: publicG.id,
    });
  });

  it("hands a SKJULT group's new id only to its members — by slug and by number (OSO-932)", async () => {
    for (const old of ["loenkammeret", String(OLD_SECRET_GROUP)]) {
      expect((await get(`/api/v1/legacy-ids/group/${old}`)).statusCode).toBe(404);
      expect((await get(`/api/v1/legacy-ids/group/${old}`, cookies.stranger)).statusCode).toBe(404);
      const member = await get(`/api/v1/legacy-ids/group/${old}`, cookies.owner);
      expect(member.statusCode).toBe(200);
      expect(member.json().data).toEqual({ id: secretG.id });
    }
  });

  it("is a 404 for a number nothing had, for a current id, and for a slug on a non-group kind", async () => {
    expect((await get("/api/v1/legacy-ids/post/999")).statusCode).toBe(404);
    expect((await get(`/api/v1/legacy-ids/post/${publicPost}`)).statusCode).toBe(404);
    expect((await get("/api/v1/legacy-ids/post/albumklubben")).statusCode).toBe(404);
  });
});

describe("the path shim (OSO-885 removes it)", () => {
  it("answers an old id in a path as the row it became", async () => {
    const byOld = await get(`/api/v1/posts/${OLD_POST}`);
    const byNew = await get(`/api/v1/posts/${publicPost}`);
    expect(byOld.statusCode).toBe(200);
    expect(byOld.json().data.id).toBe(publicPost);
    expect(byOld.json().data).toEqual(byNew.json().data);
  });

  it("maps a group ref too, and leaves an unknown old id to 404 as before", async () => {
    const res = await get(`/api/v1/groups/${OLD_PUBLIC_GROUP}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.id).toBe(publicG.id);
    expect((await get("/api/v1/posts/999")).statusCode).toBe(404);
  });
});

/**
 * A SKJULT GROUP OPENS BY ITS RANDOM ID AND BY NOTHING GUESSABLE — OSO-932.
 *
 * Its page is the shell a private group shows, for anybody holding the link.
 * The addresses from before OSO-883 — the old slug and the old sequential
 * number — were guessable, so walking /groups/1..N or a dictionary of slugs
 * must not reach a single Skjult group that existed before the cutover: they
 * resolve for its members and are the plain 404 of a group that never
 * existed for everybody else.
 */
describe("a Skjult group's addresses (OSO-932)", () => {
  const strangers = [
    ["anonymous", undefined],
    ["a signed-in non-member", "stranger"],
  ] as const;

  for (const [who, key] of strangers) {
    it(`is a 404 by legacy slug AND by old number for ${who}, like no group at all`, async () => {
      const cookie = key ? cookies[key] : undefined;
      const nothing = await get("/api/v1/groups/ingen-gruppe-her", cookie);
      expect(nothing.statusCode).toBe(404);
      for (const old of ["loenkammeret", "LOENKAMMERET", String(OLD_SECRET_GROUP)]) {
        const res = await get(`/api/v1/groups/${old}`, cookie);
        expect(res.statusCode).toBe(404);
        expect(res.body.replace(/"requestId":"[^"]*"/, "")).toBe(
          nothing.body.replace(/"requestId":"[^"]*"/, ""),
        );
        expect((await get(`/api/v1/groups/${old}/posts`, cookie)).statusCode).toBe(404);
      }
    });

    it(`opens the shell by its random id for ${who}, and keeps the posts locked`, async () => {
      const cookie = key ? cookies[key] : undefined;
      const res = await get(`/api/v1/groups/${secretG.id}`, cookie);
      expect(res.statusCode).toBe(200);
      expect(res.json().data).toMatchObject({ id: secretG.id, privacyLevel: "secret_group" });
      expect(res.json().data.can.readContent).toBe(false);
      expect((await get(`/api/v1/groups/${secretG.id}/posts`, cookie)).statusCode).toBe(404);
    });
  }

  it("resolves the legacy slug and the old number for a member", async () => {
    for (const old of ["loenkammeret", String(OLD_SECRET_GROUP)]) {
      const res = await get(`/api/v1/groups/${old}`, cookies.owner);
      expect(res.statusCode).toBe(200);
      expect(res.json().data.id).toBe(secretG.id);
    }
  });
});

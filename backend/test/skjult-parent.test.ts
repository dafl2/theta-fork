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
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * A SKJULT PARENT IS NOT NAMED ON ITS PUBLIC SUB-GROUPS — OSO-932.
 *
 * Nothing stops a parent with public sub-groups from being switched to Skjult
 * (the 0001 trigger checks a child against its parent, not the other way). Its
 * name and id then rode along on every public child: the breadcrumb on the
 * child's shell and its explore card, the "from" on a broadcast badge, the
 * parent-admin chip on an author. The `groups` RLS policy hid all three until
 * drizzle/0080 opened it; `groupListed` on the parent is what hides them now.
 */

let app: FastifyInstance;
let parent: SeededGroup;
let child: SeededGroup;
const PARENT_NAME = "zqskjultforaelder";
const cookies: Record<string, string> = {};

const get = (url: string, cookie?: string) =>
  app.inject({ method: "GET", url, ...(cookie ? { headers: { cookie } } : {}) });

const surfaces = () => [
  `/api/v1/groups/${child.id}`,
  `/api/v1/groups?q=zqoffentligtbarn&limit=100`,
  `/api/v1/groups/${child.id}/posts`,
];

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  // The scenario as it happens: a public parent with a public child, and then
  // the parent is switched to Skjult.
  parent = await createGroup({ name: PARENT_NAME, privacyLevel: "public_group" });
  child = await createGroup({
    name: "zqoffentligtbarn",
    privacyLevel: "public_group",
    parentId: parent.id,
  });
  await admin`UPDATE groups SET privacy_level = 'secret_group' WHERE id = ${parent.id}`;

  const parentAdmin = await createUser({ name: "Foraelderadmin" });
  const parentMember = await createUser({ name: "Foraeldermedlem" });
  const stranger = await createUser({ name: "Fremmed" });
  await createMembership(parentAdmin.id, parent.id, { role: "admin" });
  await createMembership(parentAdmin.id, child.id, { role: "member" });
  await createMembership(parentMember.id, parent.id, { role: "member" });
  cookies.member = await signIn(parentMember.id);
  cookies.stranger = await signIn(stranger.id);

  // The author chip: the parent's admin writing in the child.
  await createPost({ groupId: child.id, authorId: parentAdmin.id, bodyRaw: "Hej fra admin" });
  // The broadcast badge: a post the parent sent down into the child.
  const sent = await admin<{ id: number }[]>`
    INSERT INTO broadcasts (parent_group_id, author_id, body_raw)
    VALUES (${parent.id}, ${parentAdmin.id}, 'Til alle') RETURNING id`;
  await admin`
    INSERT INTO posts (container_type, container_id, group_id, author_id,
                       body_raw, body_html, published_at, broadcast_id)
    VALUES ('group', ${child.id}, ${child.id}, ${parentAdmin.id},
            'Til alle', '<p>Til alle</p>', now(), ${Number(sent[0]!.id)})`;
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("a Skjult parent on its public child (OSO-932)", () => {
  for (const who of ["anonymous", "stranger"] as const) {
    it(`names neither the parent nor its id to ${who}`, async () => {
      for (const url of surfaces()) {
        const res = await get(url, who === "stranger" ? cookies.stranger : undefined);
        expect(res.statusCode, url).toBe(200);
        const body = res.body.replace(/"requestId":"[^"]*"/, "");
        expect(body, `${who} learned the parent's name via ${url}`).not.toContain(PARENT_NAME);
        expect(body, `${who} learned the parent's id via ${url}`).not.toContain(String(parent.id));
      }
      // The badge is still a broadcast — only its parent is withheld.
      const feed = await get(`/api/v1/groups/${child.id}/posts`);
      const badges = feed
        .json<{ data: { broadcast: { parent: unknown } | null }[] }>()
        .data.filter((p) => p.broadcast != null);
      expect(badges).toHaveLength(1);
      expect(badges[0]!.broadcast!.parent).toBeNull();
    });
  }

  it("names it to a member of the parent, on every surface", async () => {
    for (const url of surfaces()) {
      const res = await get(url, cookies.member);
      expect(res.statusCode, url).toBe(200);
      expect(res.body, `the member missed the parent via ${url}`).toContain(PARENT_NAME);
    }
    const feed = (await get(`/api/v1/groups/${child.id}/posts`, cookies.member)).json<{
      data: { broadcast: { parent: { id: number } | null } | null }[];
    }>().data;
    expect(feed.find((p) => p.broadcast != null)!.broadcast!.parent!.id).toBe(parent.id);
  });
});

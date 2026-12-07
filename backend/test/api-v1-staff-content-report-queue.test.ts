import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { contentReportsRepo } from "../src/data/index.ts";
import { withData } from "../src/data/context.ts";
import { buildServer } from "../src/server.ts";
import {
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { attachUpload, createUpload, signIn } from "./groups-factories.ts";

/**
 * THETA'S QUEUE OF REPORTED POSTS AND COMMENTS, GROUPED BY WHAT WAS REPORTED.
 *
 * One item per post or comment with its reports inside, filtered by state and
 * starting on the open ones, with the content's pictures as they are now: read
 * past RLS for a site admin with no seat in the group, never copied.
 */

let app: FastifyInstance;
let staff: SeededUser;
let groupAdmin: SeededUser;
let author: SeededUser;
let reporterA: SeededUser;
let reporterB: SeededUser;
let reporterC: SeededUser;
let group: SeededGroup;
const cookies: Record<number, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  staff = await createUser({ name: "Staff Sigrid", admin: true });
  groupAdmin = await createUser({ name: "Gruppe Admin" });
  author = await createUser({ name: "Forfatter Finn" });
  reporterA = await createUser({ name: "Anmelder Anna" });
  reporterB = await createUser({ name: "Anmelder Bo" });
  reporterC = await createUser({ name: "Anmelder Cille" });
  group = await createGroup({ privacyLevel: "private_group", slug: uniq("billeder"), name: "Billeder" });
  await createMembership(groupAdmin.id, group.id, { role: "admin" });
  for (const u of [author, reporterA, reporterB, reporterC]) await createMembership(u.id, group.id);
  for (const u of [staff, groupAdmin, author, reporterA, reporterB, reporterC]) cookies[u.id] = await signIn(u.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

function req(method: "GET" | "POST", url: string, who: SeededUser, body?: unknown) {
  return app.inject({
    method,
    url: `/api/v1${url}`,
    headers: { ...CLIENT, cookie: cookies[who.id]!, "idempotency-key": randomUUID() },
    ...(body === undefined ? {} : { payload: body as object }),
  });
}

const dataOf = (res: { body: string }) => JSON.parse(res.body).data;

async function post(): Promise<number> {
  return createPost({ groupId: group.id, authorId: author.id, bodyRaw: uniq("Et opslag") });
}

async function report(postId: number, who: SeededUser = reporterA): Promise<number> {
  const res = await req("POST", `/posts/${postId}/reports`, who, { category: "threats" });
  expect(res.statusCode).toBe(201);
  return Number(dataOf(res).id);
}

describe("the pictures of a reported post", () => {
  it("are read for staff with no seat in the group, hidden by Theta or not", async () => {
    const postId = await post();
    const first = await createUpload();
    const second = await createUpload();
    await attachUpload(postId, second, 1);
    await attachUpload(postId, first, 0);
    const reportId = await report(postId);
    expect((await req("POST", `/admin/content-reports/${reportId}/hide`, staff, {})).statusCode).toBe(200);

    const byPost = await withData({ id: staff.id, isStaff: true }, (ctx) =>
      contentReportsRepo.staffAttachmentsFor(ctx, [postId]),
    );
    expect(byPost.get(postId)?.map((a) => a.uploadId)).toEqual([first, second]);
  });

  it("are read for nobody else, a group admin included", async () => {
    const postId = await post();
    await attachUpload(postId, await createUpload(), 0);
    const byPost = await withData({ id: groupAdmin.id, isStaff: false }, (ctx) =>
      contentReportsRepo.staffAttachmentsFor(ctx, [postId]),
    );
    expect(byPost.size).toBe(0);
  });
});

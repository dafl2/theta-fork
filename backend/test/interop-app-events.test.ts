import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import { notificationsRepo, withData } from "../src/data/index.ts";
import { publishPost } from "../src/modules/content/publish.ts";
import { disableApp, enableApp, removeApp } from "../src/modules/interop/admin.ts";
import {
  APP_WEBHOOK_MAX_ATTEMPTS,
  APP_WEBHOOK_RETRY_SECONDS,
  runAppWebhookJob,
} from "../src/modules/interop/apps/events.ts";
import { onMembershipChanged } from "../src/modules/interop/verification/membership-changed.ts";
import { HANDLERS } from "../src/modules/notifications/jobs.ts";
import { QUEUES, RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
import { buildServer } from "../src/server.ts";
import { as, createSignedInUser, signIn, type Session } from "./auth-helpers.ts";
import { admin, createGroup, createMembership, createPost, type SeededGroup, type SeededUser } from "./factories.ts";
import {
  FRONTEND,
  restoreEnv,
  FakeAppWebhook,
  appCall,
  appToken,
  card,
  consent,
  createConnectedApp,
  installedGroup,
  setWebhookUrl,
  type SeededApp,
} from "./interop-app-fixtures.ts";

/**
 * THETA → APP EVENTS (contracts §5, task T4): a comment on an app's post and
 * a member joining or leaving an installed group become signed CloudEvents
 * on the `theta.app-webhook` queue, enqueued after the commit and delivered
 * with the contract's own retry ladder.
 */

const saved = { THETA_INTEROP: process.env.THETA_INTEROP, FRONTEND_URL: process.env.FRONTEND_URL };

let server: FastifyInstance;
let queue: RecordingQueue;
let vores: SeededApp;
let token: string;
let group: SeededGroup;
let plainGroup: SeededGroup;
let karen: SeededUser;
let karenSession: Session;
const hook = new FakeAppWebhook(() => vores.webhookSecret);

type Job = { appId: number; event: { id: string; type: string; data: Record<string, any> }; attempt: number };
const allAppJobs = () => queue.for(QUEUES.appWebhook) as unknown as Job[];
// group.posted rides along with every visible post; the older tests count the other events.
const appJobs = () => allAppJobs().filter((j) => j.event.type !== "dk.theta.group.posted");

beforeAll(async () => {
  process.env.THETA_INTEROP = "1";
  process.env.FRONTEND_URL = FRONTEND;
  resetConfig();
  queue = new RecordingQueue();
  setJobQueue(queue);
  await hook.start();
  server = await buildServer();

  vores = await createConnectedApp({ name: "Vores DN" });
  await setWebhookUrl(vores.id, hook.url);
  token = await appToken(server, vores);
  group = await installedGroup(vores, { name: "DN Testby" });
  plainGroup = await createGroup({ name: "Strikkeklubben" });
  karen = await createSignedInUser({ name: "Karen Holm" });
  await createMembership(karen.id, group.id);
  await createMembership(karen.id, plainGroup.id);
  karenSession = await signIn(server, karen.email);
});

afterAll(async () => {
  await server.close();
  await hook.stop();
  restoreEnv(saved);
  resetConfig();
});

beforeEach(() => {
  queue.clear();
  hook.received.length = 0;
  hook.reply = () => ({ status: 200, body: { ok: true } });
});

function comment(session: Session, postId: number, text: string) {
  return as(server, session, {
    method: "POST",
    url: `/api/v1/posts/${postId}/comments`,
    payload: { bodyMarkdown: text },
  });
}

describe("dk.theta.post.commented", () => {
  it("enqueues a signed-to-be event with the comment count and an excerpt, for each comment on an app's post", async () => {
    const c = card();
    const created = await appCall(server, token, "POST", "/posts", {
      group: group.slug, author: { type: "app" }, body: "Ny sag", card: c, externalId: c.externalId,
    });
    const postId = Number(created.json().id);
    queue.clear();

    const long = `Jeg kender området godt. ${"Der er en vandhulsbestand og flere rødlistede arter. ".repeat(5)}`;
    const first = await comment(karenSession, postId, long);
    expect(first.statusCode, first.body).toBe(201);
    const [job] = appJobs();
    expect(job, "one job on theta.app-webhook").toBeDefined();
    expect(appJobs()).toHaveLength(1);
    expect(job!.appId).toBe(vores.id);
    expect(job!.attempt).toBe(1);
    expect(job!.event.type).toBe("dk.theta.post.commented");
    expect(job!.event.data).toMatchObject({
      postId: String(postId),
      externalId: c.externalId,
      url: `${FRONTEND}/grupper/${group.id}/opslag/${postId}`,
      commentCount: 1,
      comment: { id: String(first.json().data.id), authorName: "Karen Holm" },
    });
    const excerpt = job!.event.data.comment.excerpt as string;
    expect(excerpt.length).toBeLessThanOrEqual(140);
    expect(excerpt.startsWith("Jeg kender området godt.")).toBe(true);
    expect(excerpt.endsWith("…")).toBe(true);

    queue.clear();
    const reply = await as(server, karenSession, {
      method: "POST",
      url: `/api/v1/posts/${first.json().data.id}/comments`,
      payload: { bodyMarkdown: "Og et svar til mig selv" },
    });
    expect(reply.statusCode).toBe(201);
    expect(appJobs()).toHaveLength(1);
    expect(appJobs()[0]!.event.data.commentCount).toBe(2);
  });

  it("says nothing for a comment on an ordinary post", async () => {
    const postId = await createPost({ groupId: group.id, authorId: karen.id, bodyRaw: "Almindeligt opslag" });
    expect((await comment(karenSession, postId, "Hej")).statusCode).toBe(201);
    expect(appJobs()).toHaveLength(0);
  });
});

let keySeq = 0;
function webPost(session: Session, groupId: number, text: string) {
  return as(server, session, {
    method: "POST",
    url: `/api/v1/groups/${groupId}/posts`,
    headers: { "idempotency-key": `gp-${Date.now()}-${keySeq++}` },
    payload: { bodyMarkdown: text },
  });
}

const groupPosted = () => allAppJobs().filter((j) => j.event.type === "dk.theta.group.posted");

describe("dk.theta.group.posted", () => {
  it("sends group.posted to every installed app with a webhook for a new post and a new comment, ids only", async () => {
    const other = await createConnectedApp({ name: "Anden app" });
    await setWebhookUrl(other.id, hook.url);
    const g = await installedGroup(vores, { name: "Slug-gruppen" });
    await createMembership(karen.id, g.id);
    await admin`INSERT INTO connected_app_groups (app_id, group_id) VALUES (${other.id}, ${g.id})`;
    const noHook = await createConnectedApp({ name: "Uden hook" });
    await admin`INSERT INTO connected_app_groups (app_id, group_id) VALUES (${noHook.id}, ${g.id})`;
    await admin`UPDATE groups SET legacy_slug = 'dn-testby' WHERE id = ${g.id}`;
    queue.clear();

    const made = await webPost(karenSession, g.id, "Nyt fra Karen");
    expect(made.statusCode, made.body).toBe(201);
    const postId = Number(made.json().data?.id ?? made.json().id);
    const jobs = groupPosted();
    expect(jobs.map((j) => j.appId).sort()).toEqual([vores.id, other.id].sort());
    const ev = jobs[0]!.event;
    expect(ev).toMatchObject({ subject: `groups/${g.id}` });
    expect(Object.keys(ev.data).sort()).toEqual(["group", "postId", "rootId", "url"]);
    expect(ev.data).toEqual({
      group: { id: String(g.id), slug: "dn-testby" },
      postId: String(postId),
      rootId: String(postId),
      url: `${FRONTEND}/grupper/${g.id}/opslag/${postId}`,
    });

    queue.clear();
    const c = await comment(karenSession, postId, "Og en kommentar");
    expect(c.statusCode, c.body).toBe(201);
    const cid = String(c.json().data.id);
    const cj = groupPosted();
    expect(cj).toHaveLength(2);
    expect(cj[0]!.event.data).toEqual({
      group: { id: String(g.id), slug: "dn-testby" },
      postId: cid,
      rootId: String(postId),
      url: `${FRONTEND}/grupper/${g.id}/opslag/${postId}#kommentar-${cid}`,
    });
  });

  it("sends nothing for a held post, an event-discussion post, a group the app is not installed in, or the app's own post and comment", async () => {
    queue.clear();
    // a group the app is not installed in
    const plain = await webPost(karenSession, plainGroup.id, "Andet sted");
    expect(plain.statusCode, plain.body).toBe(201);
    expect(groupPosted()).toHaveLength(0);

    // a held post (approval mode, plain member)
    const strict = await installedGroup(vores, { name: "Streng" });
    await admin`UPDATE groups SET moderation_mode = 'approval_mode' WHERE id = ${strict.id}`;
    const newbie = await createSignedInUser({ name: "Nina Ny" });
    await createMembership(newbie.id, strict.id);
    const newbieSession = await signIn(server, newbie.email);
    const held = await webPost(newbieSession, strict.id, "Til godkendelse");
    expect(held.statusCode, held.body).toBe(201);
    expect(groupPosted()).toHaveLength(0);

    // a member's app comment, held in approval mode
    await consent(newbie.id, vores.id);
    const root = await createPost({ groupId: strict.id, authorId: vores.botUserId, bodyRaw: "Skriv her" });
    const heldC = await appCall(server, token, "POST", `/posts/${root}/comments`, {
      author: { type: "user", sub: String(newbie.id) }, body: "Holdt",
    });
    expect(heldC.statusCode, heldC.body).toBe(201);
    expect(groupPosted()).toHaveLength(0);

    // an event-discussion post
    const [evt] = await admin<{ id: number }[]>`
      INSERT INTO events (author_id, title, starts_at, is_private)
      VALUES (${karen.id}, 'Begivenhed', now() + interval '3 days', false) RETURNING id`;
    await admin`INSERT INTO event_groups (event_id, group_id) VALUES (${evt!.id}, ${group.id})`;
    const [ep] = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, author_id, body_raw, body_html)
      VALUES ('event', ${evt!.id}, ${group.id}, ${karen.id}, 'Diskussion', '<p>Diskussion</p>') RETURNING id`;
    await withData({ id: karen.id, isStaff: false }, (ctx) =>
      publishPost(ctx, { postId: Number(ep!.id), actorId: karen.id }),
    );
    await new Promise((r) => setTimeout(r, 50));
    expect(groupPosted()).toHaveLength(0);

    // the app's own post and comment (bot and person), while post.commented still goes out
    const c = card();
    const own = await appCall(server, token, "POST", "/posts", {
      group: group.slug, author: { type: "app" }, body: "Fra appen", card: c, externalId: c.externalId,
    });
    expect(own.statusCode, own.body).toBe(201);
    expect(groupPosted()).toHaveLength(0);
    const ownRoot = Number(own.json().id);
    const botC = await appCall(server, token, "POST", `/posts/${ownRoot}/comments`, { author: { type: "app" }, body: "Bot" });
    expect(botC.statusCode, botC.body).toBe(201);
    await consent(karen.id, vores.id);
    const perC = await appCall(server, token, "POST", `/posts/${ownRoot}/comments`, {
      author: { type: "user", sub: String(karen.id) }, body: "Person",
    });
    expect(perC.statusCode, perC.body).toBe(201);
    expect(groupPosted()).toHaveLength(0);
    expect(appJobs().filter((j) => j.event.type === "dk.theta.post.commented")).toHaveLength(2);
  });

  it("sends nothing for a published comment on a held or hidden post", async () => {
    const root = await createPost({ groupId: group.id, authorId: karen.id, bodyRaw: "Holdt tilbage" });
    await admin`UPDATE posts SET hidden_at = now() WHERE id = ${root}`;
    queue.clear();
    // Its author still reads it, and a flag-mode comment of theirs is not held itself.
    const c = await comment(karenSession, root, "Min egen kommentar");
    expect(c.statusCode, c.body).toBe(201);
    const [r] = await admin<{ hidden_at: Date | null }[]>`SELECT hidden_at FROM posts WHERE id = ${Number(c.json().data.id)}`;
    expect(r!.hidden_at).toBeNull();
    expect(groupPosted()).toHaveLength(0);
  });

  it("still sends post.commented unchanged for a comment on an app's post", async () => {
    const c = card();
    const created = await appCall(server, token, "POST", "/posts", {
      group: group.slug, author: { type: "app" }, body: "Ny sag", card: c, externalId: c.externalId,
    });
    const postId = Number(created.json().id);
    queue.clear();
    const res = await comment(karenSession, postId, "Hej");
    expect(res.statusCode, res.body).toBe(201);
    const commented = appJobs().filter((j) => j.event.type === "dk.theta.post.commented");
    expect(commented).toHaveLength(1);
    expect(Object.keys(commented[0]!.event.data).sort()).toEqual(
      ["comment", "commentCount", "externalId", "postId", "url"],
    );
    expect(groupPosted()).toHaveLength(1);
  });
});

describe("the theta.app-webhook job", () => {
  async function commentedJob(): Promise<Job> {
    const created = await appCall(server, token, "POST", "/posts", { group: group.slug, author: { type: "app" }, body: "Sag" });
    queue.clear();
    await comment(karenSession, Number(created.json().id), "En kommentar");
    const [job] = appJobs();
    queue.clear();
    return job!;
  }

  it("is the handler registered for the queue", () => {
    expect(HANDLERS[QUEUES.appWebhook]).toBeTypeOf("function");
  });

  it("delivers a signed event; a 500 schedules the next attempt on the contract's ladder, same event id", async () => {
    const job = await commentedJob();
    hook.reply = () => ({ status: 500, body: { message: "nede" } });

    const first = await runAppWebhookJob(job as unknown as Record<string, unknown>);
    expect(first).toMatchObject({ outcome: "retrying", status: 500, attempt: 1, nextInSeconds: 10 });
    expect(hook.received).toHaveLength(1);
    expect(hook.received[0]!.signatureOk).toBe(true);
    expect(hook.received[0]!.event.id).toBe(job.event.id);

    const retries = queue.jobs.filter((j) => j.queue === QUEUES.appWebhook);
    expect(retries).toHaveLength(1);
    expect(retries[0]!.options).toEqual({ retryLimit: 0, startAfterSeconds: 10 });
    const second = retries[0]!.data as unknown as Job;
    expect(second.attempt).toBe(2);
    expect(second.event.id).toBe(job.event.id);

    hook.reply = () => ({ status: 200, body: { ok: true } });
    const delivered = await runAppWebhookJob(second as unknown as Record<string, unknown>);
    expect(delivered).toMatchObject({ outcome: "delivered", status: 200, attempt: 2 });
    expect(hook.received[1]!.event.id).toBe(job.event.id);
    expect(hook.received[1]!.signatureOk).toBe(true);
  });

  it("waits 10 s, 1 min, 5 min, 30 min between attempts and stops after the fifth", async () => {
    expect(APP_WEBHOOK_RETRY_SECONDS).toEqual([10, 60, 300, 1800]);
    expect(APP_WEBHOOK_MAX_ATTEMPTS).toBe(5);
    const job = await commentedJob();
    hook.reply = () => ({ status: 503 });
    let current: Job = job;
    const delays: number[] = [];
    for (let attempt = 1; attempt <= 5; attempt++) {
      queue.clear();
      const outcome = await runAppWebhookJob({ ...current, attempt } as unknown as Record<string, unknown>);
      if (attempt < 5) {
        expect(outcome.outcome).toBe("retrying");
        const next = queue.jobs[0]!;
        delays.push(next.options!.startAfterSeconds!);
        current = next.data as unknown as Job;
      } else {
        expect(outcome.outcome).toBe("gaveUp");
        expect(queue.jobs).toHaveLength(0);
      }
    }
    expect(delays).toEqual([10, 60, 300, 1800]);
  });

  it("does nothing when the app has no webhook", async () => {
    const job = await commentedJob();
    await setWebhookUrl(vores.id, null);
    try {
      expect(await runAppWebhookJob(job as unknown as Record<string, unknown>)).toMatchObject({ outcome: "noWebhook" });
    } finally {
      await setWebhookUrl(vores.id, hook.url);
    }
  });
});

describe("dk.theta.group.member_joined / member_left", () => {
  it("announces a manual join and leave in an installed group", async () => {
    const jens = await createSignedInUser({ name: "Jens Møller" });
    const session = await signIn(server, jens.email);

    const join = await as(server, session, { method: "PUT", url: `/api/v1/groups/${group.id}/membership`, payload: {} });
    expect(join.statusCode, join.body).toBeLessThan(300);
    const [joined] = appJobs();
    expect(joined!.event.type).toBe("dk.theta.group.member_joined");
    expect(joined!.event.data).toEqual({
      group: { id: String(group.id), slug: group.slug },
      user: { sub: String(jens.id), name: "Jens Møller" },
      source: "manual",
    });

    queue.clear();
    const leave = await as(server, session, { method: "DELETE", url: `/api/v1/groups/${group.id}/membership` });
    expect(leave.statusCode, leave.body).toBe(204);
    const [left] = appJobs();
    expect(left!.event.type).toBe("dk.theta.group.member_left");
    expect(left!.event.data.source).toBe("manual");
  });

  it("says nothing in a group without an app, and nothing for a pending application", async () => {
    const ole = await createSignedInUser({ name: "Ole Bach" });
    const session = await signIn(server, ole.email);
    await as(server, session, { method: "PUT", url: `/api/v1/groups/${plainGroup.id}/membership`, payload: {} });
    expect(appJobs()).toHaveLength(0);

    const approving = await installedGroup(vores, { privacyLevel: "private_group" });
    await admin`UPDATE groups SET requires_approval = true WHERE id = ${approving.id}`;
    const res = await as(server, session, { method: "PUT", url: `/api/v1/groups/${approving.id}/membership`, payload: {} });
    expect(res.statusCode, res.body).toBeLessThan(300);
    expect(appJobs()).toHaveLength(0);
  });

  it("OSO-1452 (D8): leaving the parent also announces the members-only sub-group it left", async () => {
    const parent = await createGroup({ name: "DN Landsforening" });
    const local = await installedGroup(vores, { name: "DN Kun medlemmer", parentId: parent.id, audience: "members_only" });
    const lise = await createSignedInUser({ name: "Lise Holm" });
    await createMembership(lise.id, parent.id);
    await createMembership(lise.id, local.id);
    const session = await signIn(server, lise.email);

    queue.clear();
    const leave = await as(server, session, { method: "DELETE", url: `/api/v1/groups/${parent.id}/membership` });
    expect(leave.statusCode, leave.body).toBe(204);
    const jobs = appJobs();
    expect(jobs).toHaveLength(1);
    expect(jobs[0]!.event.type).toBe("dk.theta.group.member_left");
    expect(jobs[0]!.event.data).toMatchObject({ group: { id: String(local.id) }, user: { sub: String(lise.id) }, source: "manual" });
  });

  it("carries source: verification from the verification rules", async () => {
    await withData({ id: karen.id, isStaff: false }, (ctx) =>
      onMembershipChanged(ctx, { groupId: group.id, userId: karen.id, change: "joined", source: "verification" }),
    );
    const [job] = appJobs();
    expect(job!.event.data).toMatchObject({ source: "verification", user: { sub: String(karen.id), name: "Karen Holm" } });
  });
});

describe("a disabled or removed app (interop-admin disable / remove app)", () => {
  async function queuedCommentJob(app: SeededApp, appToken_: string, inGroup: SeededGroup): Promise<Job> {
    const created = await appCall(server, appToken_, "POST", "/posts", { group: inGroup.slug, author: { type: "app" }, body: "Sag" });
    expect(created.statusCode, created.body).toBe(201);
    queue.clear();
    await comment(karenSession, Number(created.json().id), "Før");
    const [job] = appJobs();
    expect(job?.appId).toBe(app.id);
    queue.clear();
    return job!;
  }

  it("enqueues nothing new for a disabled app, and a job queued before ends unsent and is not retried", async () => {
    const queued = await queuedCommentJob(vores, token, group);
    const postId = Number(queued.event.data.postId);
    await notificationsRepo.withSystemData((ctx) => disableApp(ctx, vores.slug));
    try {
      expect((await comment(karenSession, postId, "Under")).statusCode).toBe(201);
      await withData({ id: karen.id, isStaff: false }, (ctx) =>
        onMembershipChanged(ctx, { groupId: group.id, userId: karen.id, change: "joined", source: "verification" }),
      );
      expect(appJobs()).toHaveLength(0);

      const outcome = await runAppWebhookJob(queued as unknown as Record<string, unknown>);
      expect(outcome).toEqual({ outcome: "skipped", reason: "appDisabled", attempt: 1 });
      expect(hook.received).toHaveLength(0);
      expect(appJobs(), "no next attempt").toHaveLength(0);
    } finally {
      await notificationsRepo.withSystemData((ctx) => enableApp(ctx, vores.slug));
    }

    expect((await comment(karenSession, postId, "Efter")).statusCode).toBe(201);
    expect(appJobs()).toHaveLength(1);
  });

  it("ends a removed app's queued job unsent too", async () => {
    const other = await createConnectedApp({ name: "Kortlivet" });
    await setWebhookUrl(other.id, hook.url);
    const otherGroup = await installedGroup(other);
    await createMembership(karen.id, otherGroup.id);
    const queued = await queuedCommentJob(other, await appToken(server, other), otherGroup);

    await notificationsRepo.withSystemData((ctx) => removeApp(ctx, other.slug, { dryRun: false }));
    const outcome = await runAppWebhookJob(queued as unknown as Record<string, unknown>);
    expect(outcome).toEqual({ outcome: "skipped", reason: "appRemoved", attempt: 1 });
    expect(hook.received).toHaveLength(0);
    expect(appJobs()).toHaveLength(0);
  });
});

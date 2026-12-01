import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import { withData } from "../src/data/context.ts";
import { notify, type NotifyInput } from "../src/modules/notifications/service.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";
import { seedEvent, seedEventComment } from "./events-fixtures.ts";

/**
 * "VIS MIG MINDRE SOM DETTE" — OSO-1640
 *
 *  1. THE POST MUTE: `PUT/DELETE /posts/{id}/mute`, its state on the post, and
 *     the chokepoint: reactions, replies and comments stop, an @-mention and
 *     the author's own notices do not.
 *  2. `eventId` on a notification.
 *  3. `GET/PATCH /notifications/{id}/mute-options`: what is offered, what a
 *     write touches (the group's "Lydløs" alone), and what is refused.
 */

let app: FastifyInstance;
let author: SeededUser;
let reader: SeededUser;
let stranger: SeededUser;
let group: SeededGroup;
let closed: SeededGroup;
const cookies: Record<number, string> = {};

const call = (method: "GET" | "PUT" | "PATCH" | "DELETE" | "POST", url: string, user: SeededUser, payload?: object) =>
  app.inject({
    method,
    url: `/api/v1${url}`,
    headers: {
      "x-theta-client": "theta-test/1.0",
      cookie: cookies[user.id]!,
      "idempotency-key": randomUUID(),
    },
    ...(payload === undefined ? {} : { payload }),
  });

const data = async <T = Record<string, unknown>>(
  method: "GET" | "PUT" | "PATCH" | "POST",
  url: string,
  user: SeededUser,
  payload?: object,
): Promise<T> => {
  const res = await call(method, url, user, payload);
  expect(res.statusCode, res.body).toBeLessThan(300);
  return res.json().data as T;
};

/** A notification for `to`, written through the chokepoint as a producer would. */
const notifyAs = (actor: SeededUser | null, to: SeededUser, input: Omit<NotifyInput, "userId" | "actorId">) =>
  // A system notice is written in its recipient's own request (RLS).
  withData({ id: actor?.id ?? to.id, isStaff: false }, (ctx) =>
    notify(ctx, { ...input, userId: to.id, actorId: actor?.id ?? null }),
  );

const aboutPost = (userId: number, rootPostId: number) =>
  admin<{ notification_type: number }[]>`
    SELECT notification_type FROM notifications WHERE user_id = ${userId} AND root_post_id = ${rootPostId}`;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  author = await createUser({ name: "Forfatter" });
  reader = await createUser({ name: "Laeser" });
  stranger = await createUser({ name: "Fremmed" });
  group = await createGroup({ privacyLevel: "public_group", name: uniq("Gruppe") });
  closed = await createGroup({ privacyLevel: "private_group", name: uniq("Lukket") });
  for (const user of [author, reader]) {
    await createMembership(user.id, group.id);
    await createMembership(user.id, closed.id);
  }
  for (const user of [author, reader, stranger]) cookies[user.id] = await signIn(user.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("PUT / DELETE /posts/{id}/mute", () => {
  it("is the viewer's own, on the post", async () => {
    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Hej" });
    const muted = async (user: SeededUser) =>
      (await data<{ notificationsMuted: boolean }>("GET", `/posts/${post}`, user)).notificationsMuted;

    expect(await muted(reader)).toBe(false);
    expect((await call("PUT", `/posts/${post}/mute`, reader)).statusCode).toBe(204);
    expect((await call("PUT", `/posts/${post}/mute`, reader)).statusCode).toBe(204);
    expect(await muted(reader)).toBe(true);
    expect(await muted(author)).toBe(false);
    expect((await call("DELETE", `/posts/${post}/mute`, reader)).statusCode).toBe(204);
    expect(await muted(reader)).toBe(false);
  });

  it("404s a comment, and a post the caller cannot see", async () => {
    const post = await createPost({ groupId: closed.id, authorId: author.id, bodyRaw: "Lukket" });
    const comment = await createPost({ groupId: closed.id, authorId: reader.id, bodyRaw: "svar", parentId: post });
    expect((await call("PUT", `/posts/${comment}/mute`, reader)).statusCode).toBe(404);
    expect((await call("PUT", `/posts/${post}/mute`, stranger)).statusCode).toBe(404);
  });

  it("silences reactions, replies and comments on the thread, not a mention or the author's own notices", async () => {
    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Stille" });
    const control = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Larm" });
    expect((await call("PUT", `/posts/${post}/mute`, author)).statusCode).toBe(204);

    for (const id of [post, control]) {
      expect((await call("PUT", `/posts/${id}/reaction`, reader, { emoji: "👍" })).statusCode).toBe(200);
      expect((await call("POST", `/posts/${id}/comments`, reader, { bodyMarkdown: uniq("kommentar") })).statusCode).toBe(
        201,
      );
    }
    // The control proves the routes notify at all.
    expect((await aboutPost(author.id, control)).length).toBeGreaterThan(0);
    expect(await aboutPost(author.id, post)).toEqual([]);

    // A reaction to a comment in the thread is the thread's.
    const comment = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "min", parentId: post });
    const base = { groupId: group.id, rootPostId: post, postId: comment };
    expect(await notifyAs(reader, author, { ...base, notificationType: NOTIFICATION_TYPES.reaction })).toBeNull();
    expect(await notifyAs(reader, author, { ...base, notificationType: NOTIFICATION_TYPES.coComment })).toBeNull();
    expect(await notifyAs(reader, author, { ...base, notificationType: NOTIFICATION_TYPES.groupComment })).toBeNull();

    expect(await notifyAs(reader, author, { ...base, notificationType: NOTIFICATION_TYPES.groupMention })).not.toBeNull();
    expect(await notifyAs(null, author, { ...base, notificationType: NOTIFICATION_TYPES.mediaFailed })).not.toBeNull();
    expect(
      await notifyAs(null, author, {
        ...base,
        notificationType: NOTIFICATION_TYPES.postRejected,
        data: { reason: "x" },
      }),
    ).not.toBeNull();
    // Somebody else on the same thread still hears about it.
    expect(await notifyAs(author, reader, { ...base, notificationType: NOTIFICATION_TYPES.reaction })).not.toBeNull();
  });
});

describe("a polled feed and the mute", () => {
  it("re-sends the group's feed once the viewer mutes a post on it", async () => {
    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Poll" });
    const feed = async (ifChanged?: string) =>
      (
        await call("GET", `/groups/${group.id}/posts${ifChanged ? `?ifChanged=${encodeURIComponent(ifChanged)}` : ""}`, reader)
      ).json() as { data: { id: number; notificationsMuted: boolean }[] | null; meta: { state: string; unchanged?: boolean } };

    const first = await feed();
    expect((await feed(first.meta.state)).meta.unchanged).toBe(true);
    expect((await call("PUT", `/posts/${post}/mute`, reader)).statusCode).toBe(204);
    const after = await feed(first.meta.state);
    expect(after.meta.unchanged).toBeFalsy();
    expect(after.data!.find((c) => c.id === post)?.notificationsMuted).toBe(true);
  });
});

describe("a muted post and a mention", () => {
  it("still tells its author they were named in a reply to them", async () => {
    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Rolig" });
    const theirs = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "min", parentId: post });
    expect((await call("PUT", `/posts/${post}/mute`, author)).statusCode).toBe(204);

    const res = await call("POST", `/posts/${theirs}/comments`, reader, {
      bodyMarkdown: `@[${author.id}] godt spørgsmål`,
    });
    expect(res.statusCode, res.body).toBe(201);
    // The reply the collapse would pick is muted; the mention is not.
    expect((await aboutPost(author.id, post)).map((r) => r.notification_type)).toEqual([
      NOTIFICATION_TYPES.groupMention,
    ]);
  });
});

describe("Notification.eventId", () => {
  it("names the event of a discussion post, and nothing on a group post", async () => {
    const event = await seedEvent({ authorId: author.id, groupIds: [group.id] });
    const comment = await seedEventComment({ eventId: event.id, groupId: group.id, authorId: author.id, body: "hej" });
    const onEvent = await notifyAs(reader, author, {
      notificationType: NOTIFICATION_TYPES.reaction,
      groupId: group.id,
      rootPostId: comment,
      postId: comment,
    });
    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "x" });
    const onPost = await notifyAs(reader, author, {
      notificationType: NOTIFICATION_TYPES.reaction,
      groupId: group.id,
      rootPostId: post,
      postId: post,
    });
    expect((await data<{ eventId: number | null }>("GET", `/notifications/${onEvent!.id}`, author)).eventId).toBe(
      event.id,
    );
    expect((await data<{ eventId: number | null }>("GET", `/notifications/${onPost!.id}`, author)).eventId).toBeNull();
  });
});

describe("Notification.can.muteOptions", () => {
  it("is false only for a moderation notice with nothing else to mute", async () => {
    const can = async (id: number) =>
      (await data<{ can: { muteOptions?: boolean } }>("GET", `/notifications/${id}`, author)).can.muteOptions;
    const bare = await notifyAs(null, author, { notificationType: NOTIFICATION_TYPES.postRejected, data: { reason: "x" } });
    expect(await can(bare!.id)).toBe(false);
    expect(await data<Options>("GET", `/notifications/${bare!.id}/mute-options`, author)).toEqual({
      category: null,
      post: null,
      event: null,
      group: null,
    });

    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "x" });
    const reaction = await notifyAs(reader, author, {
      notificationType: NOTIFICATION_TYPES.reaction,
      groupId: group.id,
      rootPostId: post,
      postId: post,
    });
    expect(await can(reaction!.id)).toBe(true);
  });
});

type Options = {
  category: { key: string; push: boolean; inApp: boolean | null; email: boolean } | null;
  post: { id: number; excerpt: string | null; muted: boolean } | null;
  event: { id: number; title: string; muted: boolean } | null;
  group: { id: number; name: string; muted: boolean } | null;
};

describe("GET / PATCH /notifications/{id}/mute-options", () => {
  it("offers the kind, the whole post for a comment's reaction, and the group, as they stand", async () => {
    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Fællesspisning på fredag" });
    const comment = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "kommentar", parentId: post });
    const row = await notifyAs(reader, author, {
      notificationType: NOTIFICATION_TYPES.reaction,
      groupId: group.id,
      rootPostId: post,
      postId: comment,
    });
    const url = `/notifications/${row!.id}/mute-options`;

    expect(await data<Options>("GET", url, author)).toEqual({
      category: { key: "reactions", push: true, inApp: true, email: false },
      post: { id: post, excerpt: "Fællesspisning på fredag", muted: false },
      event: null,
      group: { id: group.id, name: group.name, muted: false },
    });

    // An override with a choice of its own, which muting the group must keep.
    expect(
      (await call("PUT", `/me/notification-preferences/groups/${group.id}`, author, { postsOverride: true })).statusCode,
    ).toBe(200);

    const after = await data<Options>("PATCH", url, author, {
      category: { push: false, inApp: false },
      post: true,
      group: true,
    });
    expect(after).toEqual({
      category: { key: "reactions", push: false, inApp: false, email: false },
      post: { id: post, excerpt: "Fællesspisning på fredag", muted: true },
      event: null,
      group: { id: group.id, name: group.name, muted: true },
    });
    const prefs = await data<{
      pushReactions: boolean;
      inAppReactions: boolean;
      pushActivity: boolean;
      groupOverrides: { group: { id: number }; muted: boolean; postsOverride: boolean | null }[];
    }>("GET", "/me/notification-preferences", author);
    expect(prefs).toMatchObject({ pushReactions: false, inAppReactions: false, pushActivity: true });
    expect(prefs.groupOverrides.find((o) => o.group.id === group.id)).toMatchObject({
      muted: true,
      postsOverride: true,
    });
    expect((await data<{ notificationsMuted: boolean }>("GET", `/posts/${post}`, author)).notificationsMuted).toBe(
      true,
    );

    // Unticked and saved, each comes back on; the override keeps its choice.
    const back = await data<Options>("PATCH", url, author, {
      category: { push: true, inApp: true },
      post: false,
      group: false,
    });
    expect(back.post!.muted).toBe(false);
    expect(back.group!.muted).toBe(false);
    expect(back.category).toMatchObject({ push: true, inApp: true });
    const again = await data<{ groupOverrides: { group: { id: number }; postsOverride: boolean | null }[] }>(
      "GET",
      "/me/notification-preferences",
      author,
    );
    expect(again.groupOverrides.find((o) => o.group.id === group.id)?.postsOverride).toBe(true);
  });

  it("offers the event, and mutes it where the event says so", async () => {
    const event = await seedEvent({ authorId: author.id, groupIds: [group.id], title: "Loppemarked" });
    const row = await notifyAs(null, reader, {
      notificationType: NOTIFICATION_TYPES.eventReminder,
      groupId: group.id,
      data: { event_title: "Loppemarked", event_id: event.id },
    });
    const url = `/notifications/${row!.id}/mute-options`;
    const options = await data<Options>("GET", url, reader);
    expect(options.event).toEqual({ id: event.id, title: "Loppemarked", muted: false });
    expect(options.category?.key).toBe("events");
    expect(options.post).toBeNull();

    expect((await data<Options>("PATCH", url, reader, { event: true })).event!.muted).toBe(true);
    expect((await data<{ muted: boolean }>("GET", `/events/${event.id}`, reader)).muted).toBe(true);
  });

  it("never offers a moderation kind, and refuses what it does not offer", async () => {
    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "afvist" });
    const row = await notifyAs(null, author, {
      notificationType: NOTIFICATION_TYPES.postRejected,
      groupId: group.id,
      rootPostId: post,
      postId: post,
      data: { reason: "x" },
    });
    const url = `/notifications/${row!.id}/mute-options`;
    const options = await data<Options>("GET", url, author);
    expect(options.category).toBeNull();
    expect(options.event).toBeNull();

    const refused = await call("PATCH", url, author, { category: { push: false }, event: true, group: true });
    expect(refused.statusCode).toBe(422);
    expect(
      refused.json<{ error: { fields: { path: string }[] } }>().error.fields.map((f) => f.path).sort(),
    ).toEqual(["category", "event"]);
    // All or nothing: the refusal wrote none of it.
    expect((await data<Options>("GET", url, author)).group!.muted).toBe(false);
    const unknown = await call("PATCH", url, author, { group: true, nonsense: true });
    expect(unknown.statusCode).toBeGreaterThanOrEqual(400);
    expect(unknown.statusCode).toBeLessThan(500);
  });

  it("never offers the kind of a request waiting on the recipient", async () => {
    const event = await seedEvent({ authorId: author.id, groupIds: [group.id] });
    for (const [notificationType, data_] of [
      [NOTIFICATION_TYPES.membershipRequest, { group_name: group.name }],
      [NOTIFICATION_TYPES.eventAttendanceRequested, { event_title: "x", event_id: event.id }],
    ] as const) {
      const row = await notifyAs(reader, author, { notificationType, groupId: group.id, data: data_ });
      const options = await data<Options>("GET", `/notifications/${row!.id}/mute-options`, author);
      expect(options.category, String(notificationType)).toBeNull();
      // The group is still there to mute; the row's menu still has the entry.
      expect(options.group?.id).toBe(group.id);
      expect((await data<{ can: { muteOptions: boolean } }>("GET", `/notifications/${row!.id}`, author)).can.muteOptions).toBe(true);
    }
  });

  it("leaves no override behind when unmuting the group leaves it saying nothing", async () => {
    const other = await createGroup({ privacyLevel: "public_group", name: uniq("Tom") });
    await createMembership(author.id, other.id);
    const post = await createPost({ groupId: other.id, authorId: author.id, bodyRaw: "x" });
    const row = await notifyAs(reader, author, {
      notificationType: NOTIFICATION_TYPES.reaction,
      groupId: other.id,
      rootPostId: post,
      postId: post,
    });
    const url = `/notifications/${row!.id}/mute-options`;
    const overrides = async () =>
      admin`SELECT muted FROM group_notification_overrides WHERE user_id = ${author.id} AND group_id = ${other.id}`;

    expect((await data<Options>("PATCH", url, author, { group: true })).group!.muted).toBe(true);
    expect(await overrides()).toEqual([{ muted: true }]);
    expect((await data<Options>("PATCH", url, author, { group: false })).group!.muted).toBe(false);
    expect(await overrides()).toEqual([]);
  });

  it("is the caller's own notification, or a 404", async () => {
    const post = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "min" });
    const row = await notifyAs(reader, author, {
      notificationType: NOTIFICATION_TYPES.reaction,
      groupId: group.id,
      rootPostId: post,
      postId: post,
    });
    expect((await call("GET", `/notifications/${row!.id}/mute-options`, reader)).statusCode).toBe(404);
    expect((await call("PATCH", `/notifications/${row!.id}/mute-options`, reader, { post: true })).statusCode).toBe(
      404,
    );
  });
});

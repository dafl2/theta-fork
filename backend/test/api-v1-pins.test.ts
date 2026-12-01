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
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * PINNING — OSO-876
 *
 * What this file pins, beyond "the two routes work":
 *
 *  1. ADMINS, NOT MODERATORS. `can.pin` is the one post capability on
 *     `canAdminister`; a moderator gets `false` on the card and `403` at the
 *     route, in that order (D11, both directions). A parent group's admin
 *     inherits it, like every admin right.
 *
 *  2. THE 409 ARMS. Already pinned, not pinned, and hidden are each a `409`
 *     the card already said `false` for — the `hide`/`unhide` precedent.
 *
 *  3. HIDING CLEARS THE PIN, in the same UPDATE, so a held row is never also a
 *     pinned row.
 *
 *  4. IT ONLY SORTS THE GROUP'S OWN LISTING — first there under the default
 *     sort — and the home feed is left alone (OSO-802).
 *
 *  5. A COMMENT HAS NO PIN ADDRESS: `404`, like an event post's.
 */

let app: FastifyInstance;

let author: SeededUser;
let member: SeededUser;
let moderator: SeededUser;
let groupAdmin: SeededUser;
let parentAdmin: SeededUser;
let stranger: SeededUser;

let parentG: SeededGroup;
let group: SeededGroup;
let privateG: SeededGroup;

const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const get = (url: string, user?: SeededUser) =>
  app.inject({
    method: "GET",
    url,
    headers: { ...CLIENT, ...(user ? { cookie: cookies[user.id]! } : {}) },
  });

const post = (url: string, user: SeededUser | null, payload?: Record<string, unknown>) =>
  app.inject({
    method: "POST",
    url,
    headers: { ...CLIENT, ...(user ? { cookie: cookies[user.id]! } : {}) },
    ...(payload === undefined ? {} : { payload }),
  });

const pin = (postId: number, user: SeededUser | null) => post(`/api/v1/posts/${postId}/pin`, user);
const unpin = (postId: number, user: SeededUser | null) => post(`/api/v1/posts/${postId}/unpin`, user);

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  author = await createUser({ name: "Forfatter" });
  member = await createUser({ name: "Medlem" });
  moderator = await createUser({ name: "Moderator" });
  groupAdmin = await createUser({ name: "Gruppeadmin" });
  parentAdmin = await createUser({ name: "Overgruppeadmin" });
  stranger = await createUser({ name: "Fremmed" });

  parentG = await createGroup({ privacyLevel: "public_group", slug: uniq("over") });
  group = await createGroup({ privacyLevel: "public_group", slug: uniq("aaben"), parentId: parentG.id });
  privateG = await createGroup({ privacyLevel: "private_group", slug: uniq("privat") });

  for (const [user, role] of [
    [author, "member"],
    [member, "member"],
    [moderator, "moderator"],
    [groupAdmin, "admin"],
  ] as const) {
    await createMembership(user.id, group.id, { role });
  }
  // The parent's admin is NOT a member of the sub-group: the right is inherited.
  await createMembership(parentAdmin.id, parentG.id, { role: "admin" });
  await createMembership(groupAdmin.id, privateG.id, { role: "admin" });
  await createMembership(author.id, privateG.id, { role: "member" });

  for (const user of [author, member, moderator, groupAdmin, parentAdmin, stranger]) {
    cookies[user.id] = await signIn(user.id);
  }
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("can.pin / can.unpin on the card (D11)", () => {
  it("is offered to a group admin and to nobody below", async () => {
    const id = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Regler" });

    const asAdmin = await get(`/api/v1/posts/${id}`, groupAdmin);
    expect(asAdmin.statusCode).toBe(200);
    expect(asAdmin.json().data.can).toMatchObject({ pin: true, unpin: false });

    const asModerator = await get(`/api/v1/posts/${id}`, moderator);
    expect(asModerator.json().data.can).toMatchObject({ pin: false, unpin: false });

    const asAuthor = await get(`/api/v1/posts/${id}`, author);
    expect(asAuthor.json().data.can).toMatchObject({ pin: false, unpin: false });

    const asMember = await get(`/api/v1/posts/${id}`, member);
    expect(asMember.json().data.can).toMatchObject({ pin: false, unpin: false });
  });

  it("is inherited by the parent group's admin", async () => {
    const id = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Fra oven" });
    const res = await get(`/api/v1/posts/${id}`, parentAdmin);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.can).toMatchObject({ pin: true, unpin: false });
  });
});

describe("POST /posts/{id}/pin and /unpin", () => {
  it("pins, flips the capability, and refuses a second pin with 409", async () => {
    const id = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Velkommen" });

    const pinned = await pin(id, groupAdmin);
    expect(pinned.statusCode).toBe(200);
    expect(pinned.json().data.isPinned).toBe(true);
    expect(pinned.json().data.can).toMatchObject({ pin: false, unpin: true });

    // The other direction of D11: `can.pin: false` is a 409 at the route.
    const again = await pin(id, groupAdmin);
    expect(again.statusCode).toBe(409);

    const unpinned = await unpin(id, groupAdmin);
    expect(unpinned.statusCode).toBe(200);
    expect(unpinned.json().data.isPinned).toBe(false);
    expect(unpinned.json().data.can).toMatchObject({ pin: true, unpin: false });

    const notPinned = await unpin(id, groupAdmin);
    expect(notPinned.statusCode).toBe(409);
  });

  it("leaves the row's clocks alone: not an edit, not activity", async () => {
    const id = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Stille" });
    const before = await get(`/api/v1/posts/${id}`, groupAdmin);
    const pinned = await pin(id, groupAdmin);
    expect(pinned.statusCode).toBe(200);
    expect(pinned.json().data.bumpedAt).toBe(before.json().data.bumpedAt);
    expect(pinned.json().data.editedAt).toBeNull();
  });

  it("is 403 for a moderator and for a member, 401 signed out", async () => {
    const id = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Nej" });
    expect((await pin(id, moderator)).statusCode).toBe(403);
    expect((await pin(id, member)).statusCode).toBe(403);
    expect((await pin(id, author)).statusCode).toBe(403);
    expect((await pin(id, null)).statusCode).toBe(401);
    // Nothing moved.
    expect((await get(`/api/v1/posts/${id}`, groupAdmin)).json().data.isPinned).toBe(false);
  });

  it("is 404 for a stranger to a private group — the read's answer, not a 403", async () => {
    const id = await createPost({ groupId: privateG.id, authorId: author.id, bodyRaw: "Privat" });
    expect((await pin(id, stranger)).statusCode).toBe(404);
  });

  it("lets the parent group's admin pin in the sub-group", async () => {
    const id = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Arv" });
    const res = await pin(id, parentAdmin);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.isPinned).toBe(true);
  });

  it("has no address for a comment", async () => {
    const root = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Rod" });
    const comment = await createPost({
      groupId: group.id,
      authorId: member.id,
      bodyRaw: "Svar",
      parentId: root,
    });
    expect((await pin(comment, groupAdmin)).statusCode).toBe(404);
    expect((await unpin(comment, groupAdmin)).statusCode).toBe(404);
  });
});

describe("pins and hiding", () => {
  it("refuses to pin a hidden post, and hiding a pinned post clears the pin", async () => {
    const id = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "Skjules" });

    expect((await pin(id, groupAdmin)).statusCode).toBe(200);

    const hidden = await post(`/api/v1/posts/${id}/hide`, moderator, {});
    expect(hidden.statusCode).toBe(200);
    expect(hidden.json().data.isHidden).toBe(true);
    expect(hidden.json().data.isPinned).toBe(false);
    // The card's `can` agrees with the row: nothing to unpin, nothing to pin.
    expect(hidden.json().data.can).toMatchObject({ pin: false, unpin: false });

    const rows = await admin<{ pinned_at: Date | null }[]>`
      SELECT pinned_at FROM posts WHERE id = ${id}`;
    expect(rows[0]!.pinned_at).toBeNull();

    // Still hidden: pinning it is a 409, the arm `can.pin` withdrew.
    expect((await pin(id, groupAdmin)).statusCode).toBe(409);

    // Shown again, it can be pinned once more.
    expect((await post(`/api/v1/posts/${id}/unhide`, moderator, {})).statusCode).toBe(200);
    expect((await pin(id, groupAdmin)).statusCode).toBe(200);
  });
});

describe("?ifChanged= sees a pin come and go", () => {
  it("moves the group listing's state on pin, and on the UNPIN of an older pin", async () => {
    const g = await createGroup({ privacyLevel: "public_group", slug: uniq("poll") });
    await createMembership(groupAdmin.id, g.id, { role: "admin" });
    await createMembership(member.id, g.id, { role: "member" });
    const a = await createPost({ groupId: g.id, authorId: groupAdmin.id, bodyRaw: "A" });
    const b = await createPost({ groupId: g.id, authorId: groupAdmin.id, bodyRaw: "B" });

    const stateNow = async () => {
      const res = await get(`/api/v1/groups/${g.slug}/posts`, member);
      expect(res.statusCode).toBe(200);
      return res.json().meta.state as string;
    };
    let previous = await stateNow();
    const moved = async (what: string) => {
      const next = await stateNow();
      expect(next, what).not.toBe(previous);
      previous = next;
    };

    expect((await pin(a, groupAdmin)).statusCode).toBe(200);
    await moved("pinning A");
    expect((await pin(b, groupAdmin)).statusCode).toBe(200);
    await moved("pinning B");
    // The newest pin stays, so max(pinned_at) is flat: only the count moves.
    expect((await unpin(a, groupAdmin)).statusCode).toBe(200);
    await moved("unpinning the OLDER pin");

    const rows = (await get(`/api/v1/groups/${g.slug}/posts`, member)).json().data as { id: number; isPinned: boolean }[];
    expect(rows.find((r) => r.id === a)!.isPinned).toBe(false);
    expect(rows.find((r) => r.id === b)!.isPinned).toBe(true);
  });
});

describe("where a pin sorts", () => {
  it("puts the post first in the group's own listing, and nowhere else", async () => {
    // A group of its own: the tests above leave pins behind in `group`, and
    // the pinned block follows the group sort, so "first" is only provable
    // where this is the one pin.
    const sortG = await createGroup({ privacyLevel: "public_group", slug: uniq("sort") });
    await createMembership(groupAdmin.id, sortG.id, { role: "admin" });
    await createMembership(member.id, sortG.id, { role: "member" });
    await createMembership(author.id, sortG.id, { role: "member" });

    // Older than everything else in this group, so only the pin can lift it.
    const old = await createPost({ groupId: sortG.id, authorId: author.id, bodyRaw: "Gammel" });
    await admin`UPDATE posts SET created_at = now() - interval '30 days',
                                 bumped_at = now() - interval '30 days'
                 WHERE id = ${old}`;
    const fresh = await createPost({ groupId: sortG.id, authorId: author.id, bodyRaw: "Ny" });

    const before = await get(`/api/v1/groups/${sortG.slug}/posts`, member);
    expect(before.statusCode).toBe(200);
    const idsBefore = before.json().data.map((p: { id: number }) => p.id);
    expect(idsBefore.indexOf(fresh)).toBeLessThan(idsBefore.indexOf(old));

    expect((await pin(old, groupAdmin)).statusCode).toBe(200);

    const after = await get(`/api/v1/groups/${sortG.slug}/posts`, member);
    const rows = after.json().data as { id: number; isPinned: boolean }[];
    expect(rows[0]!.id).toBe(old);
    expect(rows[0]!.isPinned).toBe(true);

    // The home feed keeps its own order (OSO-802): the pinned row is not first.
    const feed = await get(`/api/v1/feed`, member);
    expect(feed.statusCode).toBe(200);
    const feedIds = feed.json().data.map((e: { post: { id: number } }) => e.post.id);
    expect(feedIds).toContain(old);
    expect(feedIds[0]).not.toBe(old);
  });
});

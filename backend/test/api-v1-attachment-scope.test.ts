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
import { signIn, updateGroupRow } from "./groups-factories.ts";

/**
 * AN UPLOAD'S SCOPE IS CHECKED ON THE ATTACH — §1.11, and the WIDE half of a
 * batch-1 finding.
 *
 * THE DISCLOSURE, in full:
 *
 *   Alice uploads a file declaring `scope {"type":"group","id":<secret>}`.
 *   She then attaches that upload id to a post in a PUBLIC group.
 *   `src/data/media.ts` derives an upload's tier from what REFERENCES it, so
 *   the row flips to PUBLIC tier — and an anonymous `GET /uploads/{id}` starts
 *   answering 200 for a file that exists only because the secret group does.
 *
 * The batch-1 fix closed the READ side: `Upload.scope` is withheld from
 * everybody but the uploader, so the group id is not published. That is the
 * NARROW half — the bytes were still reachable at a public address, and a
 * file's existence there is the same positive existence signal D7 forbids for
 * the group it came from.
 *
 * The WIDE half is here: `contentRepo.findUploads` applies `scopeAdmits`, so
 * the cross-scope attach never happens. Which means these tests must FAIL if
 * that filter is removed — verified by removing it.
 */

let app: FastifyInstance;

let owner: SeededUser;
let publicG: SeededGroup;
let secretG: SeededGroup;
let otherG: SeededGroup;

const cookies: Record<string, string> = {};
const CLIENT = { "x-theta-client": "theta-test/1.0" };

/** An upload row with a DECLARED scope, owned by `userId`. */
async function upload(input: {
  userId: number;
  scopeType: string;
  scopeId: number | null;
}): Promise<number> {
  const name = `${uniq("fil")}.jpg`;
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, filesize,
                         width, height, user_id, scope_type, scope_id)
    VALUES (${uniq("sha")}, ${name}, ${`/uploads/${name}`}, 'jpg', 1234, 800, 600,
            ${input.userId}, ${input.scopeType}, ${input.scopeId})
    RETURNING id`;
  return Number(rows[0]!.id);
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  owner = await createUser({ name: "Uploader" });
  publicG = await createGroup({ privacyLevel: "public_group", slug: uniq("aaben") });
  secretG = await createGroup({ privacyLevel: "secret_group", slug: uniq("hemmelig") });
  otherG = await createGroup({ privacyLevel: "public_group", slug: uniq("anden") });

  for (const g of [publicG, secretG, otherG]) {
    await createMembership(owner.id, g.id);
  }
  // Custom emoji default to `admins_only`; the emoji cases below are about
  // the UPLOAD's scope, not about who may add, so the owner is let in as a
  // plain member.
  await updateGroupRow(publicG.id, { custom_emojis_who_can_add: "members" });
  cookies[owner.id] = await signIn(owner.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

function createPost(slug: string, uploadId: number) {
  return app.inject({
    method: "POST",
    url: `/api/v1/groups/${slug}/posts`,
    headers: {
      ...CLIENT,
      cookie: cookies[owner.id]!,
      "idempotency-key": `key-${Math.random().toString(36).slice(2)}-${Date.now()}`,
    },
    payload: {
      bodyMarkdown: "Med vedhæftning",
      attachments: [{ uploadId, kind: "image" }],
    },
  });
}

describe("POST /api/v1/groups/{ref}/posts — attachment scope", () => {
  it("accepts an upload minted for THIS group", async () => {
    const id = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: publicG.id,
    });
    const res = await createPost(publicG.slug, id);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.attachments).toHaveLength(1);
    expect(res.json().data.attachments[0].uploadId).toBe(id);
  });

  /**
   * THE REGRESSION. Verified to FAIL before the fix: with `findUploads`
   * filtering on owner alone, this answered 201 and the secret group's file
   * became public-tier.
   */
  it("REFUSES an upload minted for a SECRET group, with 422 attachmentNotOwned", async () => {
    const id = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: secretG.id,
    });
    const res = await createPost(publicG.slug, id);

    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("attachmentNotOwned");
    // Per field, so the composer can say WHICH file it refused.
    expect(res.json().error.fields[0].path).toBe("attachments.0.uploadId");

    // …and nothing was written: no attachment row anywhere for that upload.
    const rows = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM post_attachments WHERE upload_id = ${id}`;
    expect(rows[0]!.n).toBe(0);
  });

  it("refuses one minted for ANOTHER PUBLIC group too — the rule is the scope, not the privacy", async () => {
    const id = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: otherG.id,
    });
    expect((await createPost(publicG.slug, id)).statusCode).toBe(422);
  });

  it("refuses an upload minted for a different KIND of subject", async () => {
    // An avatar names no group at all; `scopeAdmits` compares the type first.
    const avatar = await upload({
      userId: owner.id,
      scopeType: "avatar",
      scopeId: null,
    });
    expect((await createPost(publicG.slug, avatar)).statusCode).toBe(422);

    const doc = await upload({
      userId: owner.id,
      scopeType: "document",
      scopeId: publicG.id,
    });
    expect((await createPost(publicG.slug, doc)).statusCode).toBe(422);
  });

  it("still accepts a LEGACY upload, which is every migrated file", async () => {
    // `scopeAdmits` accepts `legacy` everywhere: refusing them would break
    // re-attaching any file that predates the vocabulary, and they carry the
    // same ownership check they always did.
    const id = await upload({
      userId: owner.id,
      scopeType: "legacy",
      scopeId: null,
    });
    const res = await createPost(publicG.slug, id);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.attachments[0].uploadId).toBe(id);
  });

  it("still refuses somebody ELSE'S upload, correctly scoped or not", async () => {
    const alice = await createUser({ name: "Alice" });
    await createMembership(alice.id, publicG.id);
    const id = await upload({
      userId: alice.id,
      scopeType: "group",
      scopeId: publicG.id,
    });
    expect((await createPost(publicG.slug, id)).statusCode).toBe(422);
  });
});

/**
 * THE MARKDOWN-TOKEN PATH IS THE SAME WRITE, AND IT HAD THE SAME HOLE
 * `composePost` falls back to `resolveTokens` whenever the body carries an
 * attachment token and no structured `attachments` array — and that path
 * resolved an upload by URL or by content hash with NO owner check and NO
 * `scopeAdmits` check, because it predates the vocabulary and the three
 * `/theta/*` callers still need it that way.
 *
 * `POST /api/v1/groups/{ref}/posts` is not reachable this way: it 422s when
 * the composed attachment count does not match the `attachments` array it was
 * given, so a token-only body is already refused. THE OTHER TWO /api/v1
 * COMPOSERS HAVE NO SUCH GUARD — `PATCH /posts/{id}` and
 * `POST /posts/{id}/comments` both compose from a raw body and take whatever
 * the tokens resolved to.
 *
 * A member of a SECRET group can read that group's post source, so they hold
 * its `/uploads/...` addresses; putting one in a public group's comment wrote
 * the identical `post_attachments` row and re-tiered the file. The same hole
 * as the structured cross-scope attach, spelled differently.
 */
describe("the markdown-token path carries the same scope rule", () => {
  async function urlOf(uploadId: number): Promise<string> {
    const rows = await admin<{ url: string }[]>`
      SELECT url FROM uploads WHERE id = ${uploadId}`;
    return rows[0]!.url;
  }

  async function seedPost(): Promise<number> {
    const good = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: publicG.id,
    });
    const created = await createPost(publicG.slug, good);
    expect(created.statusCode).toBe(201);
    return created.json().data.id as number;
  }

  function comment(postId: number, url: string) {
    return app.inject({
      method: "POST",
      url: `/api/v1/posts/${postId}/comments`,
      headers: { ...CLIENT, cookie: cookies[owner.id]! },
      payload: { bodyMarkdown: `Se her\n\n![billede](${url})` },
    });
  }

  function edit(postId: number, url: string) {
    return app.inject({
      method: "PATCH",
      url: `/api/v1/posts/${postId}`,
      headers: { ...CLIENT, cookie: cookies[owner.id]! },
      payload: { bodyMarkdown: `Rettet\n\n![billede](${url})` },
    });
  }

  async function attachmentRows(uploadId: number): Promise<number> {
    const rows = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM post_attachments WHERE upload_id = ${uploadId}`;
    return rows[0]!.n;
  }

  it("a COMMENT accepts a token for an upload minted for this group", async () => {
    const postId = await seedPost();
    const id = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: publicG.id,
    });
    const res = await comment(postId, await urlOf(id));
    expect(res.statusCode).toBe(201);
    expect(await attachmentRows(id)).toBe(1);
  });

  it("a COMMENT refuses a token naming a SECRET group's upload", async () => {
    const postId = await seedPost();
    const id = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: secretG.id,
    });
    const res = await comment(postId, await urlOf(id));
    // The token path DROPS what it may not use, exactly as it drops an
    // unresolvable token; what matters is that the row never lands, because
    // the row is what re-tiers the file.
    expect(await attachmentRows(id)).toBe(0);
    expect(res.json().data?.attachments ?? []).toEqual([]);
  });

  it("a COMMENT refuses a token naming somebody ELSE'S upload", async () => {
    const postId = await seedPost();
    const mallory = await createUser({ name: "Mallory2" });
    const id = await upload({
      userId: mallory.id,
      scopeType: "group",
      scopeId: publicG.id,
    });
    await comment(postId, await urlOf(id));
    expect(await attachmentRows(id)).toBe(0);
  });

  /**
   * `PATCH /posts/{id}` writes attachment rows ONLY when the caller named the
   * structured field (§1.7: an absent field means "leave it"), so a token in
   * the body cannot reach `post_attachments` on the edit path at all. Pinned
   * because it is the reason this route needs no second check — remove that
   * condition and the token path becomes reachable here too.
   */
  it("an EDIT never lands a token-named upload, whatever its scope", async () => {
    const postId = await seedPost();
    const id = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: secretG.id,
    });
    const res = await edit(postId, await urlOf(id));
    expect(res.statusCode).toBe(200);
    expect(await attachmentRows(id)).toBe(0);
  });

  it("still accepts a LEGACY upload of the caller's, as the structured path does", async () => {
    const postId = await seedPost();
    const id = await upload({
      userId: owner.id,
      scopeType: "legacy",
      scopeId: null,
    });
    const res = await comment(postId, await urlOf(id));
    expect(res.statusCode).toBe(201);
    expect(await attachmentRows(id)).toBe(1);
  });
});

describe("PATCH /api/v1/posts/{id} — the same rule on the edit path", () => {
  it("does not let an edit smuggle in a cross-scope upload", async () => {
    const good = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: publicG.id,
    });
    const created = await createPost(publicG.slug, good);
    expect(created.statusCode).toBe(201);
    const postId = created.json().data.id;

    const smuggled = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: secretG.id,
    });
    const res = await app.inject({
      method: "PATCH",
      url: `/api/v1/posts/${postId}`,
      headers: { ...CLIENT, cookie: cookies[owner.id]! },
      payload: { attachments: [{ uploadId: smuggled, kind: "image" }] },
    });

    // The edit path drops an unusable attachment rather than 422ing (it has
    // always behaved that way for an upload the author does not own). What
    // matters is that the row never lands.
    expect(res.statusCode).toBe(200);
    expect(res.json().data.attachments).toEqual([]);
    const rows = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM post_attachments WHERE upload_id = ${smuggled}`;
    expect(rows[0]!.n).toBe(0);
  });
});

/**
 * THE SAME RULE ON THE CUSTOM-EMOJI PATH — the other reference branch
 * `custom_emojis.upload_id` is one of the eight FKs
 * `src/data/media.ts#referencedAndVisible` derives an upload's tier from, so
 * it re-tiers a file exactly as `post_attachments` does — and this route
 * consumed a bare `SELECT id FROM uploads WHERE id = ?`. Mounting a secret
 * group's file as a PUBLIC group's emoji republished it, unsigned and
 * CDN-cacheable, with the emoji list handing out the address.
 *
 * The disclosure at the top of this file, one table over.
 */
describe("POST /api/v1/groups/{ref}/emojis — the same rule on the emoji path", () => {
  let counter = 0;
  const code = (): string => {
    counter += 1;
    return `emoji_scope_${counter}`;
  };

  function createEmoji(slug: string, uploadId: number) {
    return app.inject({
      method: "POST",
      url: `/api/v1/groups/${slug}/emojis`,
      headers: { ...CLIENT, cookie: cookies[owner.id]! },
      payload: { shortcode: code(), uploadId },
    });
  }

  it("accepts an upload minted for THIS group's emoji", async () => {
    const id = await upload({
      userId: owner.id,
      scopeType: "emoji",
      scopeId: publicG.id,
    });
    expect((await createEmoji(publicG.slug, id)).statusCode).toBe(201);
  });

  it("REFUSES a SECRET group's file, which the insert would republish", async () => {
    const id = await upload({
      userId: owner.id,
      scopeType: "group",
      scopeId: secretG.id,
    });
    const res = await createEmoji(publicG.slug, id);
    expect(res.statusCode).toBe(422);

    const rows = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM custom_emojis WHERE upload_id = ${id}`;
    expect(rows[0]!.n).toBe(0);
  });

  it("refuses one minted for ANOTHER group's emoji", async () => {
    const id = await upload({
      userId: owner.id,
      scopeType: "emoji",
      scopeId: otherG.id,
    });
    expect((await createEmoji(publicG.slug, id)).statusCode).toBe(422);
  });

  it("refuses somebody ELSE'S upload, however it is scoped", async () => {
    const mallory = await createUser({ name: "Mallory" });
    const id = await upload({
      userId: mallory.id,
      scopeType: "emoji",
      scopeId: publicG.id,
    });
    expect((await createEmoji(publicG.slug, id)).statusCode).toBe(422);
  });

  it("still accepts a LEGACY upload of the caller's, as every other path does", async () => {
    const id = await upload({
      userId: owner.id,
      scopeType: "legacy",
      scopeId: null,
    });
    expect((await createEmoji(publicG.slug, id)).statusCode).toBe(201);
  });
});

import { createHash } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import sharp from "sharp";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../src/config.ts";
import * as mediaData from "../src/data/media.ts";
import {
  mediaDeadline,
  stateHit,
  stateOfParts,
  stateOfPayload,
  stateRefreshAt,
  stateWithMedia,
} from "../src/http/state.ts";
import { forgetPublicMedia } from "../src/modules/media/cache.ts";
import {
  MEDIA_V1_PREFIX,
  mediaUrlV1,
  signatureExpiry,
} from "../src/modules/media/sign-url.ts";
import { MEDIA_PREFIX } from "../src/modules/media/url.ts";
import { NOTIFICATION_TYPES } from "../src/modules/notifications/types.ts";
import {
  canonicalStorageUrl,
  originalKey,
  resetUploadStore,
  uploadStore,
} from "../src/modules/uploads/store.ts";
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
import { attachUpload, signIn, updateGroupRow } from "./groups-factories.ts";
import { insertSealedMessages } from "./dm-crypto-helpers.ts";

/**
 * EVERY `/api/v1` MEDIA URL — completeness audit §2
 *
 * `/api/v1` responses were full of `/theta/media/<id>`. §2.14 deletes `/theta/*`
 * at Step 4, so every one of them was a countdown; and `mediaUrl()` is
 * TIER-BLIND, so a DM attachment and a secret group's photo came out as the
 * same unsigned, world-readable, CDN-cacheable address as a public avatar,
 * authorized only by the legacy route's session check.
 *
 * WHY A PREFIX ASSERTION IS NOT ENOUGH, AND IS THE TRAP
 * The whole bug is that a URL can have the RIGHT PREFIX and the WRONG
 * CREDENTIAL. `expect(url).toMatch("/api/v1/media")` passes for a secret
 * group's cover served unsigned to an anonymous crawler, which is a worse
 * outcome than the prefix it replaced. So every resource here is proven three
 * ways:
 *
 *   1. A PUBLIC-TIER upload serializes UNSIGNED, and byte-identically between
 *      two requests in the same window — that byte-identity is the property
 *      the CDN and the browser image cache depend on (`signatureExpiry`).
 *   2. A PROTECTED-TIER upload serializes SIGNED — `?exp=&sig=` — for the DM
 *      attachment, the secret group's cover, its post attachment and its
 *      emoji, which are the four classes whose reference is NOT a public
 *      group.
 *   3. The signed URL ACTUALLY FETCHES through the real byte route, the same
 *      path WITHOUT its credential 404s, and a tampered signature 404s. A
 *      signature nothing verifies is decoration.
 *
 * And one more, because the cost is what makes the correct answer survivable:
 * the tier is ONE statement per page (`mediaRepo.publicTierFor`), whatever N
 * is. A serializer that awaited the tier per row would be an N+1 on the feed.
 *
 * THE BYTES ARE REAL BYTES. The local store is pointed at a temp directory and
 * seeded through `canonicalStorageUrl`, exactly as `test/media.test.ts` does
 * it, so "the signed URL fetches" is a real 200 with a real image behind it
 * and not a mock agreeing with itself.
 */

let app: FastifyInstance;
let root: string;

// fixtures

function pngBytes(width = 60, height = 40): Promise<Buffer> {
  return sharp({
    create: { width, height, channels: 3, background: { r: 10, g: 60, b: 120 } },
  })
    .png()
    .toBuffer();
}

/** An upload row with its bytes on disk at the canonical storage key. */
async function seedUpload(
  options: { extension?: string; bytes?: Buffer; contentType?: string } = {},
): Promise<number> {
  const extension = options.extension ?? "png";
  const bytes = options.bytes ?? (await pngBytes());
  const sha1 = createHash("sha1")
    .update(bytes)
    .update(uniq("salt"))
    .digest("hex");
  const storageUrl = canonicalStorageUrl({ sha1, extension });
  await uploadStore().put(
    originalKey(sha1, extension),
    bytes,
    options.contentType ?? "image/png",
  );
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, content_type,
                         filesize, width, height)
    VALUES (${sha1}, ${`billede.${extension}`}, ${storageUrl}, ${extension},
            ${options.contentType ?? "image/png"}, ${bytes.byteLength}, 60, 40)
    RETURNING id`;
  return Number(rows[0]!.id);
}

function get(url: string, cookie?: string) {
  return app.inject({
    method: "GET",
    url,
    ...(cookie ? { headers: { cookie } } : {}),
  });
}

// the assertions

const SIGNED = /\?exp=\d+&sig=k[0-9]+\.[A-Za-z0-9_-]+$/;

/** A URL inside `/api/v1/media` carrying no credential. */
function expectUnsigned(url: string | null | undefined, label: string): void {
  expect(url, label).toBeTypeOf("string");
  expect(url, `${label}: must be an /api/v1 address`).toContain(
    `${MEDIA_V1_PREFIX}/`,
  );
  expect(url, `${label}: must not be a /theta address`).not.toContain(
    MEDIA_PREFIX,
  );
  expect(url, `${label}: public tier carries no signature`).not.toMatch(SIGNED);
}

/** A URL inside `/api/v1/media` carrying `?exp=&sig=`. */
function expectSigned(url: string | null | undefined, label: string): void {
  expect(url, label).toBeTypeOf("string");
  expect(url, `${label}: must be an /api/v1 address`).toContain(
    `${MEDIA_V1_PREFIX}/`,
  );
  expect(url, `${label}: must not be a /theta address`).not.toContain(
    MEDIA_PREFIX,
  );
  expect(url, `${label}: protected tier MUST carry a signature`).toMatch(SIGNED);
}

// setup

let owner: SeededUser;
let member: SeededUser;
let stranger: SeededUser;
let ownerS: string;
let memberS: string;
let strangerS: string;

let publicG: SeededGroup;
let secretG: SeededGroup;

let publicPostId: number;
let secretPostId: number;
let publicAttachmentUpload: number;
let secretAttachmentUpload: number;
let svgUpload: number;
let publicCoverUpload: number;
let secretCoverUpload: number;
let profileCoverUpload: number;
let dmUpload: number;
let publicEmojiUpload: number;
let secretEmojiUpload: number;
let eventCoverUpload: number;
let publicEventId: number;
let conversationId: number;

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "theta-v1-media-"));
  process.env.UPLOADS_DRIVER = "local";
  process.env.UPLOADS_LOCAL_ROOT = root;
  delete process.env.UPLOADS_PUBLIC_BASE_URL;
  /**
   * THE MEMO IS OFF. `modules/media/cache.ts` answers a repeated tier question
   * for free, which is the right production behaviour and would let a wrong
   * serializer pass here on a verdict some other test warmed. Every assertion
   * below wants the database's answer.
   */
  process.env.MEDIA_PUBLIC_CACHE_TTL_SECONDS = "0";
  resetConfig();
  resetUploadStore();
  forgetPublicMedia();

  app = await buildServer();
  await app.ready();

  owner = await createUser({ active: true });
  member = await createUser({ active: true });
  stranger = await createUser({ active: true });
  ownerS = await signIn(owner.id);
  memberS = await signIn(member.id);
  strangerS = await signIn(stranger.id);

  publicG = await createGroup({ privacyLevel: "public_group" });
  secretG = await createGroup({ privacyLevel: "secret_group" });
  for (const g of [publicG, secretG]) {
    await createMembership(owner.id, g.id, { role: "admin" });
    await createMembership(member.id, g.id, { role: "member" });
  }

  publicCoverUpload = await seedUpload();
  secretCoverUpload = await seedUpload();
  await updateGroupRow(publicG.id, { cover_image_id: publicCoverUpload });
  await updateGroupRow(secretG.id, { cover_image_id: secretCoverUpload });

  publicPostId = await createPost({
    groupId: publicG.id,
    authorId: owner.id,
    bodyRaw: "offentligt",
  });
  publicAttachmentUpload = await seedUpload();
  await attachUpload(publicPostId, publicAttachmentUpload, 0, "image");

  /**
   * AN SVG, and it is here for the rendition gate rather than for the tier.
   * `attachments.kind` is derived from `IMAGE_EXTENSIONS`, which contains
   * `svg`; `RASTER_EXTENSIONS` — what `sharp` will actually decode — does not.
   */
  svgUpload = await seedUpload({
    extension: "svg",
    bytes: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'),
    contentType: "image/svg+xml",
  });
  await attachUpload(publicPostId, svgUpload, 1, "image");

  secretPostId = await createPost({
    groupId: secretG.id,
    authorId: owner.id,
    bodyRaw: "hemmeligt",
  });
  secretAttachmentUpload = await seedUpload();
  await attachUpload(secretPostId, secretAttachmentUpload, 0, "image");

  publicEmojiUpload = await seedUpload();
  secretEmojiUpload = await seedUpload();
  await admin`
    INSERT INTO custom_emojis (group_id, upload_id, shortcode, created_by_id)
    VALUES (${publicG.id}, ${publicEmojiUpload}, ${uniq("aben").replace(/[^a-z0-9_]/g, "")}, ${owner.id})`;
  await admin`
    INSERT INTO custom_emojis (group_id, upload_id, shortcode, created_by_id)
    VALUES (${secretG.id}, ${secretEmojiUpload}, ${uniq("skjult").replace(/[^a-z0-9_]/g, "")}, ${owner.id})`;
  await updateGroupRow(publicG.id, { custom_emojis_enabled: true });
  await updateGroupRow(secretG.id, { custom_emojis_enabled: true });

  profileCoverUpload = await seedUpload();
  await admin`
    INSERT INTO user_profiles (user_id, cover_image_id)
    VALUES (${owner.id}, ${profileCoverUpload})
    ON CONFLICT (user_id) DO UPDATE SET cover_image_id = excluded.cover_image_id`;

  eventCoverUpload = await seedUpload();
  const eventRows = await admin<{ id: number }[]>`
    INSERT INTO events (author_id, title, starts_at, cover_image_id, is_private)
    VALUES (${owner.id}, 'Aabent moede', now() + interval '5 days',
            ${eventCoverUpload}, false)
    RETURNING id`;
  publicEventId = Number(eventRows[0]!.id);
  await admin`
    INSERT INTO event_groups (event_id, group_id)
    VALUES (${publicEventId}, ${publicG.id})`;

  const convRows = await admin<{ id: number }[]>`
    INSERT INTO conversations (created_by_id) VALUES (${owner.id}) RETURNING id`;
  conversationId = Number(convRows[0]!.id);
  for (const userId of [owner.id, member.id]) {
    await admin`
      INSERT INTO conversation_participants (conversation_id, user_id, state)
      VALUES (${conversationId}, ${userId}, 'accepted')`;
  }
  const msgRows = (
    await insertSealedMessages(conversationId, [
      { seq: 1, authorId: owner.id, bodyRaw: "et billede", bodyHtml: "<p>et billede</p>" },
    ])
  ).map((id) => ({ id }));
  dmUpload = await seedUpload();
  await admin`
    INSERT INTO message_attachments (message_id, upload_id, position, kind)
    VALUES (${Number(msgRows[0]!.id)}, ${dmUpload}, 0, 'image')`;
}, 60_000);

afterAll(async () => {
  await app?.close();
  await closeFactories();
  await rm(root, { recursive: true, force: true });
  delete process.env.MEDIA_PUBLIC_CACHE_TTL_SECONDS;
  resetConfig();
  resetUploadStore();
});

// 1. the prefix, on every emitter §2

describe("no /api/v1 response carries a /theta/media address", () => {
  /**
   * THE SWEEP. One assertion per emitter the audit names, made against the RAW
   * BODY rather than against a field, because the failure this catches is a
   * field nobody thought to look at — which is exactly how ten of these
   * survived the port with only `avatarObject()` fixed.
   */
  const surfaces: [string, () => Promise<{ statusCode: number; body: string }>][] =
    [
      ["PostCard.attachments (feed)", () => get(`/api/v1/groups/${publicG.slug}/posts`, memberS)],
      ["Post.attachments (detail)", () => get(`/api/v1/posts/${publicPostId}`, memberS)],
      ["Group.coverImageUrl", () => get(`/api/v1/groups/${publicG.slug}`, memberS)],
      ["GroupSummary listing", () => get("/api/v1/groups", memberS)],
      ["GroupAttachment gallery", () => get(`/api/v1/groups/${publicG.slug}/attachments`, memberS)],
      ["Message.attachments", () => get(`/api/v1/conversations/${conversationId}/messages`, memberS)],
      ["UserProfile.coverUrl", () => get(`/api/v1/users/${owner.id}`, memberS)],
      /**
       * `Me` carries an AVATAR and, today, no profile stanza:
       * `buildMeProfile` is exported and `buildMe()` does not call it yet (see
       * the note on `MeProfileSchema`). So this row proves the avatar arm, and
       * `buildMeProfile`'s own cover URL is proven by `UserProfile.coverUrl`
       * above — the same builder, the same tier read — until `Me` grows the
       * field the schema is waiting for.
       */
      ["Me.avatar", () => get("/api/v1/me", ownerS)],
      ["Event.coverUrl", () => get(`/api/v1/events/${publicEventId}`, memberS)],
      ["CustomEmoji.url", () => get(`/api/v1/groups/${publicG.slug}/emojis`, memberS)],
      ["LinkPreview.imageUrl", () =>
        get(`/api/v1/link-previews?url=${encodeURIComponent(`/grupper/${publicG.slug}`)}`, memberS)],
    ];

  for (const [label, call] of surfaces) {
    it(`${label} is inside /api/v1`, async () => {
      const res = await call();
      expect(res.statusCode, `${label} setup`).toBe(200);
      expect(res.body, `${label} still emits ${MEDIA_PREFIX}`).not.toContain(
        MEDIA_PREFIX,
      );
      expect(res.body, `${label} emits no media URL at all`).toContain(
        MEDIA_V1_PREFIX,
      );
    });
  }
});

/**
 * ════════════════════════ 1b. every cover names the `cover` variant ═════════
 *
 * The four cover serializers used to emit `full` — the ORIGINAL BYTES — which
 * was only ever safe because covers happened to come from the cropper.
 * `UPLOADS_MAX_IMAGE_DIMENSION` is 0 by decision (D4), so the ceiling has to be
 * on the serving side — and it was five, not four: `LinkPreview.imageUrl`
 * (`routes/v1/link-previews.ts#coverTier`) is the same `cover_image_id` column
 * on a surface the audit's table did not list. A sixth that forgot would be
 * invisible until somebody uploaded a 12 MP one, which is why this sweep names
 * the producers rather than testing one of them.
 *
 * THIS IS THE WHOLE WIRE CHANGE, AND IT IS NOT ONE. `cover` is a variant name
 * inside an opaque signed URL, not a `Rendition` — `RENDITIONS` still reads
 * `full | thumb | grid`, `openapi.json` does not move and the generated client
 * does not regenerate. See `mediaUrlV1Variant`.
 */
describe("every cover surface serves the `cover` rendition, not `full`", () => {
  const covers: [string, () => Promise<{ statusCode: number; json: <T>() => T }>][] =
    [
      ["Group.coverImageUrl", () => get(`/api/v1/groups/${publicG.slug}`, memberS)],
      ["UserProfile.coverUrl", () => get(`/api/v1/users/${owner.id}`, memberS)],
      ["Event.coverUrl", () => get(`/api/v1/events/${publicEventId}`, memberS)],
      [
        "LinkPreview.imageUrl",
        () =>
          get(
            `/api/v1/link-previews?url=${encodeURIComponent(`/grupper/${publicG.slug}`)}`,
            memberS,
          ),
      ],
    ];

  for (const [label, call] of covers) {
    it(`${label} names /cover`, async () => {
      const res = await call();
      expect(res.statusCode, label).toBe(200);
      const data = res.json<{
        data: {
          coverImageUrl?: string | null;
          coverUrl?: string | null;
          imageUrl?: string | null;
        };
      }>().data;
      const url = data.coverImageUrl ?? data.coverUrl ?? data.imageUrl;
      expect(url, `${label} has a cover`).toBeTruthy();
      expect(url!.split("?")[0], label).toMatch(
        new RegExp(`^${MEDIA_V1_PREFIX}/\\d+/cover$`),
      );
    });
  }

  /**
   * And the signature minted for it is real: the payload is
   * `mediav1:<id>:cover:<exp>`, verified against the variant the path names, so
   * a protected cover fetches on its own credential and on no other.
   */
  // FLIPPED ON PURPOSE BY OSO-932: the protected cover was the secret
  // group's, and no group cover is protected any more (a Skjult group's shell
  // opens by link). A PRIVATE EVENT's cover is.
  it("a protected cover's `cover` signature fetches the bytes", async () => {
    const cover = await seedUpload();
    const rows = await admin<{ id: number }[]>`
      INSERT INTO events (author_id, title, starts_at, cover_image_id, is_private)
      VALUES (${owner.id}, 'Lukket moede', now() + interval '5 days', ${cover}, true)
      RETURNING id`;
    const eventId = Number(rows[0]!.id);
    await admin`INSERT INTO event_groups (event_id, group_id) VALUES (${eventId}, ${secretG.id})`;
    const res = await get(`/api/v1/events/${eventId}`, memberS);
    expect(res.statusCode).toBe(200);
    const url = res.json<{ data: { coverUrl: string } }>().data.coverUrl;
    expectSigned(url, "private event cover");
    expect(url.split("?")[0]).toMatch(new RegExp(`^${MEDIA_V1_PREFIX}/\\d+/cover$`));
    expect((await app.inject({ method: "GET", url })).statusCode).toBe(200);
    // The same signature on a different variant is not a credential for it.
    expect(
      (await app.inject({ method: "GET", url: url.replace("/cover?", "/full?") }))
        .statusCode,
    ).toBe(404);
  });
});

// 2. public tier: unsigned and byte-identical

describe("a PUBLIC-tier upload serializes unsigned", () => {
  it("post attachment, cover, emoji, profile cover and event cover", async () => {
    const post = await get(`/api/v1/posts/${publicPostId}`, memberS);
    const attachments = post.json<{
      data: { attachments: { uploadId: number; url: string; renditions: { thumb: string; grid: string; display: string } | null }[] };
    }>().data.attachments;
    const image = attachments.find((a) => a.uploadId === publicAttachmentUpload)!;
    expectUnsigned(image.url, "public post attachment url");
    expectUnsigned(image.renditions!.thumb, "public attachment thumb");
    expectUnsigned(image.renditions!.grid, "public attachment grid");
    expectUnsigned(image.renditions!.display, "public attachment display");
    expect(image.renditions!.display).toMatch(/\/cover$/);

    const group = await get(`/api/v1/groups/${publicG.slug}`, memberS);
    expectUnsigned(
      group.json<{ data: { coverImageUrl: string } }>().data.coverImageUrl,
      "public group cover",
    );

    const emojis = await get(`/api/v1/groups/${publicG.slug}/emojis`, memberS);
    expectUnsigned(
      emojis.json<{ data: { url: string }[] }>().data[0]!.url,
      "public group emoji",
    );

    const profile = await get(`/api/v1/users/${owner.id}`, memberS);
    expectUnsigned(
      profile.json<{ data: { coverUrl: string } }>().data.coverUrl,
      "profile cover",
    );

    const event = await get(`/api/v1/events/${publicEventId}`, memberS);
    expectUnsigned(
      event.json<{ data: { coverUrl: string } }>().data.coverUrl,
      "public event cover",
    );
  });

  /**
   * THE PROPERTY THE CDN AND THE BROWSER CACHE DEPEND ON. A public URL is
   * immutable, so two reads inside the same window must produce the same
   * string — and a PROTECTED one must too, because `signatureExpiry` rounds
   * the expiry to the window rather than to `now`. A URL that changed per
   * request would be a cache miss on every scroll.
   */
  it("is byte-identical between two requests in the same window", async () => {
    const read = async () =>
      (await get(`/api/v1/posts/${publicPostId}`, memberS)).json<{
        data: { attachments: { uploadId: number; url: string }[] };
      }>().data.attachments.find((a) => a.uploadId === publicAttachmentUpload)!.url;
    expect(await read()).toBe(await read());

    const readDm = async () =>
      (await get(`/api/v1/conversations/${conversationId}/messages`, memberS)).json<{
        data: { attachments: { url: string }[] }[];
      }>().data.flatMap((m) => m.attachments).map((a) => a.url)[0]!;
    expect(await readDm()).toBe(await readDm());
  });
});

// 3. protected tier: signed, every class

describe("a PROTECTED-tier upload serializes SIGNED", () => {
  it("a DM attachment — the most private content on the platform", async () => {
    const res = await get(`/api/v1/conversations/${conversationId}/messages`, memberS);
    expect(res.statusCode).toBe(200);
    const attachments = res
      .json<{ data: { attachments: { uploadId: number; url: string; renditions: { thumb: string } | null }[] }[] }>()
      .data.flatMap((m) => m.attachments);
    const dm = attachments.find((a) => a.uploadId === dmUpload)!;
    expectSigned(dm.url, "DM attachment url");
    expectSigned(dm.renditions!.thumb, "DM attachment thumb");
  });

  /**
   * FLIPPED ON PURPOSE BY OSO-932: the Skjult group's COVER was signed here
   * too. Its shell — cover included — opens for anybody with the link now, so
   * the cover is public tier like a private group's (the test below), and
   * only the group's CONTENT stays protected.
   */
  it("a Skjult group's post attachment and emoji — but not its cover", async () => {
    const group = await get(`/api/v1/groups/${secretG.slug}`, memberS);
    expect(group.statusCode).toBe(200);
    expectUnsigned(
      group.json<{ data: { coverImageUrl: string } }>().data.coverImageUrl,
      "Skjult group cover",
    );

    const post = await get(`/api/v1/posts/${secretPostId}`, memberS);
    expect(post.statusCode).toBe(200);
    const attachment = post.json<{
      data: { attachments: { uploadId: number; url: string }[] };
    }>().data.attachments[0]!;
    expect(attachment.uploadId).toBe(secretAttachmentUpload);
    expectSigned(attachment.url, "secret group post attachment");

    const emojis = await get(`/api/v1/groups/${secretG.slug}/emojis`, memberS);
    expect(emojis.statusCode).toBe(200);
    expectSigned(
      emojis.json<{ data: { url: string }[] }>().data[0]!.url,
      "secret group emoji",
    );
  });

  /**
   * A PRIVATE GROUP'S COVER IS PUBLIC TIER, and it is the case a tier derived
   * from `privacyLevel` would get wrong in the direction that BREAKS the
   * product rather than leaks: `src/data/media.ts` uses the SHELL rule
   * (`groupExists`) for a cover, because a private group's name, description
   * and picture are how somebody finds it and applies to join.
   */
  it("but a PRIVATE group's cover is public tier — the shell rule, not 'is it public'", async () => {
    const privateG = await createGroup({ privacyLevel: "private_group" });
    const cover = await seedUpload();
    await updateGroupRow(privateG.id, { cover_image_id: cover });

    const res = await get(`/api/v1/groups/${privateG.slug}`, strangerS);
    expect(res.statusCode).toBe(200);
    expectUnsigned(
      res.json<{ data: { coverImageUrl: string } }>().data.coverImageUrl,
      "private group cover",
    );
  });
});

// 4. the signature is real: it fetches, or 404s

describe("the signed URL is a credential the byte route actually checks", () => {
  async function signedDmUrl(): Promise<string> {
    const res = await get(`/api/v1/conversations/${conversationId}/messages`, memberS);
    const url = res
      .json<{ data: { attachments: { uploadId: number; url: string }[] }[] }>()
      .data.flatMap((m) => m.attachments)
      .find((a) => a.uploadId === dmUpload)!.url;
    expectSigned(url, "DM url under test");
    return url;
  }

  it("fetches for the holder — anonymously, with no session at all", async () => {
    const url = await signedDmUrl();
    // NO COOKIE. That is D16: the URL carries its own credential, because an
    // <Image> in React Native and an <img> in an email carry no session.
    const res = await get(url);
    expect([200, 302]).toContain(res.statusCode);
  });

  // OSO-1628: an iPad home-screen web app reads the file with `fetch` to hand
  // it to the share sheet, so it must come from this origin, as a file.
  it("?download=1 streams it here as an attachment, and is still no credential", async () => {
    const url = await signedDmUrl();
    const res = await get(`${url}&download=1`);
    expect(res.statusCode).toBe(200);
    expect(String(res.headers["content-disposition"])).toMatch(/^attachment; filename\*=UTF-8''/);

    const bare = url.slice(0, url.indexOf("?"));
    expect((await get(`${bare}?download=1`, memberS)).statusCode).toBe(404);
  });

  it("404s without the credential, and 404s with a tampered one", async () => {
    const url = await signedDmUrl();
    const bare = url.slice(0, url.indexOf("?"));

    const unsigned = await get(bare);
    expect(unsigned.statusCode, "the path alone must not serve").toBe(404);
    // Not even for the entitled member: the byte route does not look at the
    // session, which is the behaviour change `routes/v1/media.ts` documents.
    expect((await get(bare, memberS)).statusCode).toBe(404);

    const tampered = url.replace(/sig=(.)/, (_m, c: string) =>
      `sig=${c === "A" ? "B" : "A"}`,
    );
    expect(tampered).not.toBe(url);
    expect((await get(tampered)).statusCode, "a forged signature").toBe(404);

    // And a signature minted for one upload does not travel to another.
    const swapped = url.replace(
      `${MEDIA_V1_PREFIX}/${dmUpload}/`,
      `${MEDIA_V1_PREFIX}/${secretAttachmentUpload}/`,
    );
    expect((await get(swapped)).statusCode, "a signature reused on another id").toBe(404);
  });

  it("never hands the signed URL to someone the resource 404s for", async () => {
    // The credential is only ever minted INSIDE a representation the viewer is
    // entitled to. A stranger does not get a weaker URL — they get no URL.
    expect((await get(`/api/v1/posts/${secretPostId}`, strangerS)).statusCode).toBe(404);
    // (The Skjult group itself was the second case here until OSO-932; its
    // shell is now 200 to a stranger, and carries no signed URL.)
    expect((await get(`/api/v1/groups/${secretG.id}/posts`, strangerS)).statusCode).toBe(404);
    expect(
      (await get(`/api/v1/conversations/${conversationId}/messages`, strangerS)).statusCode,
    ).toBe(404);
  });
});

// 5. the page cost does not scale

describe("the tier costs ONE statement per page, whatever N is", () => {
  /**
   * THE N+1 THIS DESIGN EXISTS TO PREVENT. `mediaUrlV1` needs one bit per
   * upload and the bit is a QUERY. A serializer that awaited it per row would
   * be sixty statements on a feed page of sixty attachments, against a pool of
   * ten — so the assertion is on the SHAPE of the call, not on a timing.
   */
  it("one attachment and twelve attachments cost the same one call", async () => {
    const spy = vi.spyOn(mediaData, "publicTierFor");

    const small = await createPost({
      groupId: publicG.id,
      authorId: owner.id,
      bodyRaw: "et billede",
    });
    await attachUpload(small, await seedUpload(), 0, "image");

    const big = await createPost({
      groupId: publicG.id,
      authorId: owner.id,
      bodyRaw: "mange billeder",
    });
    for (let i = 0; i < 12; i += 1) {
      await attachUpload(big, await seedUpload(), i, "image");
    }

    spy.mockClear();
    const one = await get(`/api/v1/posts/${small}`, memberS);
    expect(one.statusCode).toBe(200);
    const callsForOne = spy.mock.calls.length;

    spy.mockClear();
    const many = await get(`/api/v1/posts/${big}`, memberS);
    expect(many.statusCode).toBe(200);
    const callsForTwelve = spy.mock.calls.length;

    expect(
      many.json<{ data: { attachments: unknown[] } }>().data.attachments.length,
    ).toBe(12);
    expect(callsForOne, "a one-attachment post").toBeLessThanOrEqual(1);
    expect(callsForTwelve, "twelve attachments must not cost twelve").toBe(
      callsForOne,
    );

    spy.mockRestore();
  });

  it("a whole feed page of many posts is still one call", async () => {
    const spy = vi.spyOn(mediaData, "publicTierFor");
    for (let i = 0; i < 5; i += 1) {
      const id = await createPost({
        groupId: publicG.id,
        authorId: owner.id,
        bodyRaw: `feed ${i}`,
      });
      await attachUpload(id, await seedUpload(), 0, "image");
    }

    spy.mockClear();
    const res = await get(`/api/v1/groups/${publicG.slug}/posts`, memberS);
    expect(res.statusCode).toBe(200);
    expect(spy.mock.calls.length, "one batched tier statement per page").toBe(1);
    // And it was ONE call carrying MANY ids, not many calls carrying one.
    expect((spy.mock.calls[0]![1] as readonly number[]).length).toBeGreaterThan(1);
    spy.mockRestore();
  });
});

// 6. renditions only for raster bytes

describe("renditions are advertised only for bytes the renderer can resize", () => {
  /**
   * `keyFor` answers a thumbnail request for a non-raster upload with THE
   * ORIGINAL, which is correct for a route and a trap in a representation: a
   * client rendering `renditions.thumb` on a 40 MB SVG downloads the 40 MB
   * SVG. Under a signature it is worse — the byte route refuses a rendition it
   * cannot render, so the advertised thumbnail simply 404s.
   */
  it("an SVG attachment has renditions: null, and its original still resolves", async () => {
    const res = await get(`/api/v1/posts/${publicPostId}`, memberS);
    const attachments = res.json<{
      data: { attachments: { uploadId: number; url: string; renditions: unknown }[] };
    }>().data.attachments;

    const svg = attachments.find((a) => a.uploadId === svgUpload)!;
    expect(svg.renditions, "an SVG is an image kind but not raster").toBeNull();
    expectUnsigned(svg.url, "svg original");

    const png = attachments.find((a) => a.uploadId === publicAttachmentUpload)!;
    expect(png.renditions, "a PNG keeps its renditions").not.toBeNull();
  });
});

// 7. the STORED custom-emoji URL, relocated on read

describe("a stored /theta/media custom-emoji URL is relocated on the way out", () => {
  /**
   * `reactions.custom_emoji_url` is a COLUMN, written by `mediaUrl()` at
   * reaction time and carried by every migrated row. Nothing can re-mint it,
   * so the serializer parses the stored string back to the upload row it names
   * and rebuilds it on the v1 builder — `modules/media/relocate.ts`.
   */
  it("PostCard.reactions[].url and the reactor list are both v1 addresses", async () => {
    const shortcode = uniq("hjerte").replace(/[^a-z0-9_]/g, "");
    const emojiUpload = await seedUpload();
    await admin`
      INSERT INTO custom_emojis (group_id, upload_id, shortcode, created_by_id)
      VALUES (${publicG.id}, ${emojiUpload}, ${shortcode}, ${owner.id})`;

    // Write the row the way the legacy path did: the stored URL is a
    // /theta/media string, which is exactly what a migrated row carries.
    const stored = `${MEDIA_PREFIX}/${emojiUpload}`;
    await admin`
      INSERT INTO reactions (post_id, user_id, emoji, custom_emoji_url)
      VALUES (${publicPostId}, ${member.id}, ${shortcode}, ${stored})`;

    const detail = await get(`/api/v1/posts/${publicPostId}`, memberS);
    expect(detail.statusCode).toBe(200);
    const counts = detail.json<{
      data: { reactions: { counts: { emoji: string; url: string | null }[] } };
    }>().data.reactions.counts;
    const count = counts.find((c) => c.emoji === shortcode)!;
    expectUnsigned(count.url, "relocated reaction url");
    expect(count.url).toContain(`${MEDIA_V1_PREFIX}/${emojiUpload}/`);

    const reactors = await get(`/api/v1/posts/${publicPostId}/reactions`, memberS);
    expect(reactors.statusCode).toBe(200);
    const row = reactors
      .json<{ data: { emoji: string; url: string | null }[] }>()
      .data.find((r) => r.emoji === shortcode)!;
    expectUnsigned(row.url, "relocated reactor url");
  });

  /**
   * THE EMOJI PICKER'S TOP ROW takes its URLs from `customEmojiMap`, which is
   * the REPOSITORY's own wire format — `/theta/media/<id>`, correct for the
   * `/theta` routes that also read it and a countdown on this one. It is a
   * different code path from the reaction summary above and it gets its own
   * assertion, because "a fix applied to one call site of a rule that had
   * eleven" is a bug this port has already shipped.
   */
  it("GET /me/emoji-frequencies relocates the picker's URLs too", async () => {
    const shortcode = uniq("stjerne").replace(/[^a-z0-9_]/g, "");
    const emojiUpload = await seedUpload();
    await admin`
      INSERT INTO custom_emojis (group_id, upload_id, shortcode, created_by_id)
      VALUES (${publicG.id}, ${emojiUpload}, ${shortcode}, ${owner.id})`;
    await admin`
      INSERT INTO user_emoji_frequencies (user_id, emoji, custom_emoji_url, count, last_used_at)
      VALUES (${member.id}, ${shortcode}, ${`${MEDIA_PREFIX}/${emojiUpload}`}, 9, now())`;

    const res = await get(
      `/api/v1/me/emoji-frequencies?groups=${publicG.id}`,
      memberS,
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body).not.toContain(MEDIA_PREFIX);
    const row = res
      .json<{ data: { emoji: string; url: string | null }[] }>()
      .data.find((r) => r.emoji === shortcode)!;
    expectUnsigned(row.url, "relocated emoji-frequency url");
    expect(row.url).toContain(`${MEDIA_V1_PREFIX}/${emojiUpload}/`);
  });

  /**
   * AND THE DM SIDE, WHICH DID NOT EVEN CARRY A MEDIA URL
   * `dmsRepo.resolveCustomEmojiUrl` returned `uploads.url` — the STORAGE PATH
   * — so `Message.reactions[].url` on `/api/v1` was
   * `/uploads/default/original/1X/<sha>.png`: cutover blocker F-1's exact
   * shape, served by the unauthorized `GET /uploads/*` (quirk U2), and deleted
   * by the same step. It names the ROW now, which is what makes it
   * relocatable onto the signed builder at all.
   */
  it("a DM reaction's emoji URL is a v1 address, not a storage path", async () => {
    const shortcode = uniq("dmemo").replace(/[^a-z0-9_]/g, "");
    const emojiUpload = await seedUpload();
    await admin`
      INSERT INTO custom_emojis (group_id, upload_id, shortcode, created_by_id)
      VALUES (${publicG.id}, ${emojiUpload}, ${shortcode}, ${owner.id})`;

    const before = await get(
      `/api/v1/conversations/${conversationId}/messages`,
      memberS,
    );
    const messageId = before.json<{ data: { id: number }[] }>().data[0]!.id;

    const put = await app.inject({
      method: "PUT",
      url: `/api/v1/messages/${messageId}/reactions/${encodeURIComponent(shortcode)}`,
      headers: { cookie: memberS, "x-theta-client": "theta-test/1.0" },
    });
    expect(put.statusCode, put.body).toBe(200);
    expect(put.body, "the write's own summary").not.toContain("/uploads/");
    const written = put.json<{
      data: { reactions: { emoji: string; url: string | null }[] };
    }>().data.reactions.find((r) => r.emoji === shortcode)!;
    expectUnsigned(written.url, "DM reaction emoji url (write response)");

    const after = await get(
      `/api/v1/conversations/${conversationId}/messages`,
      memberS,
    );
    const read = after
      .json<{ data: { reactions: { emoji: string; url: string | null }[] }[] }>()
      .data.flatMap((m) => m.reactions)
      .find((r) => r.emoji === shortcode)!;
    expectUnsigned(read.url, "DM reaction emoji url (thread read)");
    expect(read.url).toContain(`${MEDIA_V1_PREFIX}/${emojiUpload}/`);
  });

  /**
   * A STRING THAT NAMES NO UPLOAD ROW PASSES THROUGH. The same column holds
   * pre-migration values — absolute CDN URLs, `/images/emoji/...` — and
   * blanking one would delete an image that still resolves.
   */
  it("leaves a non-media string alone rather than blanking it", async () => {
    const shortcode = uniq("gammel").replace(/[^a-z0-9_]/g, "");
    await admin`
      INSERT INTO reactions (post_id, user_id, emoji, custom_emoji_url)
      VALUES (${publicPostId}, ${owner.id}, ${shortcode},
              'https://cdn.example.test/emoji/gammel.png')`;

    const detail = await get(`/api/v1/posts/${publicPostId}`, memberS);
    const counts = detail.json<{
      data: { reactions: { counts: { emoji: string; url: string | null }[] } };
    }>().data.reactions.counts;
    expect(counts.find((c) => c.emoji === shortcode)!.url).toBe(
      "https://cdn.example.test/emoji/gammel.png",
    );
  });
});

// 4b. the storage path the relocation let through

/**
 * A STORED STRING THAT NAMES BYTES, NOT A ROW — cutover blocker F-1
 * `relocateEmojiUrl` returned an unparseable string untouched, and the shape
 * the ETL and every pre-batch reaction actually wrote is not a CDN URL — it is
 * `/uploads/default/original/1X/<sha1>.png`, the STORAGE PATH. So the audit
 * §2 defect the batch reports as closed was still on the wire for every
 * migrated reaction: an address that encodes where the bytes live, carrying no
 * tier and no signature, and deleted along with `/uploads/*` at Step 4.
 *
 * BOTH HALVES ARE ASSERTED. The batch's handoff names the DM one; the post
 * twin (`ReactionSummary.counts[].url`) goes through the same chokepoint and
 * was not named, which is exactly how the first version of this fix reached
 * one call site of a rule that had five.
 */
describe("a storage path never reaches the /api/v1 wire", () => {
  const STORAGE = "/uploads/default/original/1X/" + "a".repeat(40) + ".png";
  /** What production writes, and what `keyForUrl()` returns null for (M2). */
  const SEAWEED =
    "//theta-seaweedfs-filer:8333/theta/original/1X/" + "b".repeat(40) + ".png";

  it("blanks it on a DM reaction rather than publishing it", async () => {
    const messages = await get(
      `/api/v1/conversations/${conversationId}/messages`,
      memberS,
    );
    const messageId = messages.json<{ data: { id: number }[] }>().data[0]!.id;
    const shortcode = uniq("etl").replace(/[^a-z0-9_]/g, "");
    await admin`
      INSERT INTO message_reactions (message_id, user_id, emoji, custom_emoji_url)
      VALUES (${messageId}, ${owner.id}, ${shortcode}, ${STORAGE})`;

    const res = await get(
      `/api/v1/conversations/${conversationId}/messages`,
      memberS,
    );
    expect(res.statusCode, res.body).toBe(200);
    expect(res.body, "no storage path anywhere in the document").not.toContain(
      "/original/1X/",
    );
    const row = res
      .json<{ data: { reactions: { emoji: string; url: string | null }[] }[] }>()
      .data.flatMap((m) => m.reactions)
      .find((r) => r.emoji === shortcode)!;
    expect(row.url).toBeNull();
  });

  it("blanks it on a post reaction too, in both spellings", async () => {
    const one = uniq("etlpost").replace(/[^a-z0-9_]/g, "");
    const two = uniq("etlprod").replace(/[^a-z0-9_]/g, "");
    // A POST OF ITS OWN: a post reaction is one-per-user, and the tests above
    // have already spent `owner`'s and `member`'s on `publicPostId`.
    const postId = await createPost({
      groupId: publicG.id,
      authorId: owner.id,
      bodyRaw: "etl-reaktioner",
    });
    await admin`
      INSERT INTO reactions (post_id, user_id, emoji, custom_emoji_url)
      VALUES (${postId}, ${member.id}, ${one}, ${STORAGE})`;
    await admin`
      INSERT INTO reactions (post_id, user_id, emoji, custom_emoji_url)
      VALUES (${postId}, ${stranger.id}, ${two}, ${SEAWEED})`;

    const detail = await get(`/api/v1/posts/${postId}`, memberS);
    expect(detail.statusCode, detail.body).toBe(200);
    expect(detail.body).not.toContain("/original/1X/");
    const counts = detail.json<{
      data: { reactions: { counts: { emoji: string; url: string | null }[] } };
    }>().data.reactions.counts;
    expect(counts.find((c) => c.emoji === one)!.url).toBeNull();
    expect(counts.find((c) => c.emoji === two)!.url).toBeNull();

    const reactors = await get(`/api/v1/posts/${postId}/reactions`, memberS);
    expect(reactors.body).not.toContain("/original/1X/");
  });
});

// 5. the poll token and the signature's clock §1.10

/**
 * `?ifChanged=` MUST MOVE WHEN THE SIGNED URL IN THE PAYLOAD IS ABOUT TO DIE
 *
 * The batch that put `?exp=&sig=` on `Attachment.url` made every pollable
 * response TIME-DEPENDENT and left the token built from content marks alone.
 * The failure, reproduced end to end below: a client reads a private group's
 * feed (or an idle DM thread), gets `meta.state`, polls it while nobody
 * writes, and is told `unchanged` with the same token — while the very URLs
 * it is still rendering start coming back 404 from the byte route. Nothing
 * ever tells it to re-read. §1.10's rule is that the token moves when anything
 * the response RENDERS changes, and the URL is part of what it renders.
 *
 * The fix is in `src/http/state.ts` and is NOT "mix `signatureExpiry()` into
 * every token": that would make every pollable read on the site answer
 * "changed" on the hour, together, and would defeat the conditional read for a
 * page of public media that has no clock at all. The token carries the
 * EARLIEST `exp` of the payload it was minted for, only when the payload has
 * one, and gives up on it a per-token number of seconds EARLY. The two
 * properties that makes load-bearing — a margin that is never zero, and a
 * spread that is never synchronised — are asserted directly at the production
 * window at the bottom of this block, because a fix that trades a broken image
 * for a thundering herd is not a fix.
 */
describe("the poll token knows when its media expires", () => {
  /**
   * A two-second signing window, so a production hour passes in four seconds.
   * `signatureExpiry` rounds UP past a full window, so a URL minted now dies
   * somewhere in `(now + window, now + 2*window]` — `2*window + 1` seconds is
   * therefore the shortest sleep that GUARANTEES the credential is refused.
   */
  const WINDOW = 2;
  const DEAD_MS = (2 * WINDOW + 1) * 1000;

  beforeAll(() => {
    process.env.MEDIA_SIGNED_WINDOW_SECONDS = String(WINDOW);
    resetConfig();
  });

  afterAll(() => {
    delete process.env.MEDIA_SIGNED_WINDOW_SECONDS;
    resetConfig();
  });

  const sleep = (ms: number): Promise<void> =>
    new Promise((resolve) => setTimeout(resolve, ms));

  /** The first signed media URL anywhere in a response body. */
  function signedUrlIn(body: string): string | null {
    const match = body.match(/"(\/api\/v1\/media\/[^"]*\?exp=\d+&sig=[^"]+)"/);
    return match ? match[1]! : null;
  }

  function metaOf(res: { body: string }): {
    state?: string;
    unchanged?: boolean;
  } {
    return JSON.parse(res.body).meta ?? {};
  }

  /**
   * THE SHARED SCENARIO, run against each pollable read that can carry a
   * signed URL. The steps are the reviewer's probe, in order:
   *
   *  1. read it, and prove the URL it hands out actually fetches;
   *  2. poll immediately — a hit, which is the behaviour being preserved;
   *  3. let a signature window pass with NOBODY WRITING;
   *  4. prove the URL the client is still holding is now REFUSED (404);
   *  5. poll again — this must NOT be `unchanged`, and the document it
   *     returns must carry a URL that fetches.
   *
   * Step 5 is the assertion that fails before the fix, on all three reads.
   */
  async function pollSurvivesAWindow(path: string, cookie: string): Promise<void> {
    const first = await get(path, cookie);
    expect(first.statusCode, first.body).toBe(200);

    const url = signedUrlIn(first.body);
    expect(url, `${path} must carry a signed media URL for this viewer`).toBeTypeOf(
      "string",
    );
    const held = url!;
    expect((await get(held, cookie)).statusCode, "the URL handed out fetches").toBe(
      200,
    );

    const token = metaOf(first).state;
    expect(token, `${path} must publish meta.state`).toBeTypeOf("string");

    const sep = path.includes("?") ? "&" : "?";
    const poll = (): Promise<{ statusCode: number; body: string }> =>
      get(`${path}${sep}ifChanged=${encodeURIComponent(token!)}`, cookie);

    const immediate = await poll();
    expect(immediate.statusCode, immediate.body).toBe(200);
    expect(metaOf(immediate).unchanged, "an immediate poll is still a hit").toBe(
      true,
    );
    /**
     * AND IT ECHOES THE CLIENT'S OWN TOKEN, deadline and all. A client that
     * persists only the last response has to keep a token that still knows
     * when its payload dies; echoing the freshly computed content state here
     * would strip the deadline and put it straight back in the frozen state.
     */
    expect(metaOf(immediate).state, "the hit echoes the token it was sent").toBe(
      token,
    );

    await sleep(DEAD_MS);

    expect(
      (await get(held, cookie)).statusCode,
      "the URL the polling client is still rendering is refused now",
    ).toBe(404);

    const later = await poll();
    expect(later.statusCode, later.body).toBe(200);
    expect(
      metaOf(later).unchanged,
      "the token must NOT still say unchanged: the payload it names is dead",
    ).toBeUndefined();

    const fresh = signedUrlIn(later.body);
    expect(fresh, "the re-read carries a fresh signed URL").toBeTypeOf("string");
    expect(fresh).not.toBe(held);
    expect(
      (await get(fresh!, cookie)).statusCode,
      "and the fresh URL fetches",
    ).toBe(200);
  }

  /**
   * WHY STEP 2 ABOVE IS A THEOREM AND NOT A RACE — the flake this replaces
   * "An immediate poll is still a hit" is two HTTP round trips apart from the
   * read that minted the token, so it holds only if the token is still fresh
   * a whole second later. It was not, for half of all wall-clock seconds, and
   * the three tests below therefore failed on roughly one CI run in eight —
   * on whichever of them happened to straddle a tick, which is why the same
   * assertion kept surfacing on unrelated branches in different sub-cases.
   *
   * THE ARITHMETIC, at this describe's `WINDOW = 2`. `signatureExpiry` was
   * `ceil((s + W)/W)*W`, which on a second `s` divisible by `W` returns
   * `s + W` — ONE boundary out, life exactly one window — and `refreshLead`
   * at `W = 2` is pinned to `W - 1 = 1`. So a token minted on an even second
   * had `refreshAt == s + 1`, and `stateHit` requires `now < refreshAt`: the
   * poll had to land in the SAME second as the read to hit at all. Every odd
   * second was fine, which is exactly the shape of an intermittent failure.
   *
   * `signatureExpiry` is `(floor(s/W) + 2) * W` now, so life at mint is
   * `(W, 2W]` and `refreshAt >= s + 2` for every second — one full tick of
   * slack at a two-second window, and 450 s at the production one.
   *
   * This is pure arithmetic over the real functions, so it is deterministic
   * where the three integration tests below can only be probable: it walks
   * consecutive seconds, both parities, with a nonce that varies so
   * `refreshLead` is exercised across its range rather than at one hash.
   */
  it("a token minted in ANY second stays a hit across the next tick", () => {
    for (let s = 1_000_000; s < 1_000_060; s++) {
      const content = stateOfParts("groupPosts", s, "newest");
      // The wire shape `stateWithMedia` writes: content, deadline, nonce.
      const nonce = (s % 0x1000000).toString(16).padStart(6, "0");
      const token = `${content}.${signatureExpiry(s * 1000)}-${nonce}`;
      expect(stateRefreshAt(token), `minted at second ${s}`).toBeGreaterThanOrEqual(
        s + 2,
      );
      expect(
        stateHit(token, content, (s + 1) * 1000),
        `minted at second ${s}, polled a tick later`,
      ).toBe(true);
    }
  });

  it("GET /groups/{slug}/posts — a private group's feed", async () => {
    await pollSurvivesAWindow(`/api/v1/groups/${secretG.slug}/posts`, memberS);
  }, 30_000);

  it("GET /conversations/{id}/messages — an idle DM thread", async () => {
    await pollSurvivesAWindow(
      `/api/v1/conversations/${conversationId}/messages`,
      memberS,
    );
  }, 30_000);

  it("GET /feed — the home feed", async () => {
    await pollSurvivesAWindow("/api/v1/feed", memberS);
  }, 30_000);

  /**
   * Public-tier media: a hit inside the window, a re-read after it — OSO-415.
   *
   * This test used to assert that a public-tier page keeps its token across ANY
   * number of windows, on the grounds that it has no credential and no clock.
   * The credential half is right and the conclusion was wrong: a public URL
   * does not expire, but THE TIER UNDER IT CAN BE REVOKED. Flip the group to
   * secret and every one of those URLs starts 404ing while nobody posts, so no
   * content mark moves and the poll answered `unchanged` forever — a screen of
   * broken images with nothing left to tell it. See `src/http/state.ts`.
   *
   * So the contract is now the one the protected tier already had: at most one
   * full re-read per client per window, and the immediate poll — the one at
   * 1 Hz, the one the mechanism exists for — is still a hit.
   */
  it("a page of public-tier media polls free inside a window", async () => {
    const path = `/api/v1/groups/${publicG.slug}/posts`;
    const first = await get(path, memberS);
    expect(first.statusCode, first.body).toBe(200);
    expect(signedUrlIn(first.body), "this page is public tier").toBeNull();
    const token = metaOf(first).state!;

    const immediate = await get(
      `${path}?ifChanged=${encodeURIComponent(token)}`,
      memberS,
    );
    expect(immediate.statusCode, immediate.body).toBe(200);
    expect(metaOf(immediate).unchanged, "an immediate poll is a hit").toBe(true);
    expect(metaOf(immediate).state).toBe(token);
  }, 30_000);

  /**
   * …AND GIVES UP ON ITS PAYLOAD WITHIN ONE, because the tier is revocable and
   * nothing about the CONTENT would ever say so. Nobody writes between the two
   * reads here; the second one is a full document anyway.
   */
  it("a page of public-tier media re-reads once the window has passed", async () => {
    const path = `/api/v1/groups/${publicG.slug}/posts`;
    const first = await get(path, memberS);
    expect(first.statusCode, first.body).toBe(200);
    const token = metaOf(first).state!;

    await sleep(DEAD_MS);

    const later = await get(
      `${path}?ifChanged=${encodeURIComponent(token)}`,
      memberS,
    );
    expect(later.statusCode, later.body).toBe(200);
    expect(
      metaOf(later).unchanged,
      "a window later the client is told to re-read, tier flip or not",
    ).toBeUndefined();
    expect(metaOf(later).state, "…with a token that is not the stale one").not.toBe(
      token,
    );
  }, 30_000);

  /**
   * …AND `GET /me` DOES NOT PAY THAT PRICE, because its content state IS the
   * hash of its own document (OSO-415 follow-up).
   *
   * `/me` carries an avatar, which is a bare public-tier address, so the arm
   * above would deadline it and cost every signed-in client a full `/me`
   * re-read once per media window. It buys nothing: `stateOfPayload` rebuilds
   * and hashes the whole document on every poll, and an upload
   * `users.avatar_upload_id` points at is public tier unconditionally
   * (`data/media.ts`) — the only way it stops being one is the reference going
   * away, which changes the address in this very document and moves the hash.
   * `hashesTheDocument` says so. `GET /notifications` is the same read.
   *
   * Without that flag this test fails: a window later the poll returns the
   * whole document instead of `unchanged`.
   */
  it("GET /me still polls free across a window: its own hash watches the tier", async () => {
    const pictured = await createUser({ active: true });
    const cookie = await signIn(pictured.id);
    const avatar = await seedUpload();
    await admin`UPDATE users SET avatar_upload_id = ${avatar} WHERE id = ${pictured.id}`;

    const first = await get("/api/v1/me", cookie);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.body, "the avatar is a bare public-tier address").toContain(
      `${MEDIA_V1_PREFIX}/${avatar}/s48`,
    );
    const token = metaOf(first).state!;
    expect(token, "…and it buys no deadline suffix").not.toContain(".");

    await sleep(DEAD_MS);

    const later = await get(
      `/api/v1/me?ifChanged=${encodeURIComponent(token)}`,
      cookie,
    );
    expect(later.statusCode, later.body).toBe(200);
    expect(
      metaOf(later).unchanged,
      "a window later this is still a hit: nothing in /me expires on a clock",
    ).toBe(true);
    expect(metaOf(later).state).toBe(token);
  }, 30_000);

  /**
   * …AND NEITHER DOES `GET /notifications`, WHICH IS PINNED HERE RATHER THAN
   * ASSERTED IN A COMMENT.
   *
   * The flag was claimed for this read in prose one review round before the
   * call actually passed it, and nothing was red in between. So this is the
   * test that makes the two agree: the bell's state is
   * `stateOfPayload({items, hasMore})` — a SUPERSET of the rows
   * `stateWithMedia` deadlines — and the only media a notification row carries
   * is an actor avatar, which `data/media.ts` gives no tier predicate at all.
   * Removing the reference is the only thing that takes the address away, and
   * that rewrites the address inside the hashed document.
   *
   * Drop `{hashesTheDocument: true}` in `routes/v1/notifications.ts` and the
   * two assertions this hangs on go red: the token grows a `.exp-nonce`
   * suffix, and a window later the 5-second poll is charged a full re-read.
   */
  it("GET /notifications still polls free across a window", async () => {
    const viewer = await createUser({ active: true });
    const cookie = await signIn(viewer.id);
    await createMembership(viewer.id, publicG.id, { role: "member" });

    const actor = await createUser({ active: true });
    const avatar = await seedUpload();
    await admin`UPDATE users SET avatar_upload_id = ${avatar} WHERE id = ${actor.id}`;
    await admin`
      INSERT INTO notifications
        (user_id, notification_type, actor_id, group_id, root_post_id, post_id, data)
      VALUES (${viewer.id}, ${NOTIFICATION_TYPES.reply}, ${actor.id},
              ${publicG.id}, ${publicPostId}, ${publicPostId}, '{}'::jsonb)`;

    const first = await get("/api/v1/notifications", cookie);
    expect(first.statusCode, first.body).toBe(200);
    expect(first.body, "the actor's avatar is a bare public-tier address").toContain(
      `${MEDIA_V1_PREFIX}/${avatar}/s48`,
    );
    expect(signedUrlIn(first.body), "and nothing in the bell signs").toBeNull();
    const token = metaOf(first).state!;
    expect(token, "…so it buys no deadline suffix").not.toContain(".");

    await sleep(DEAD_MS);

    const later = await get(
      `/api/v1/notifications?ifChanged=${encodeURIComponent(token)}`,
      cookie,
    );
    expect(later.statusCode, later.body).toBe(200);
    expect(
      metaOf(later).unchanged,
      "a window later this is still a hit: nothing in the bell expires on a clock",
    ).toBe(true);
    expect(metaOf(later).state).toBe(token);
  }, 30_000);

  /**
   * THE SAME ROOT CAUSE ONE LAYER DOWN: the BYTE route used to answer a
   * signature-authorized request with `private, max-age=3600` — a flat hour,
   * which at the default `MEDIA_SIGNED_WINDOW_SECONDS` is exactly the FLOOR of
   * the credential's remaining life. A URL minted on a window boundary is
   * cached for precisely as long as it is valid, so the browser's revalidation
   * lands on the second `verifyMediaSignature` starts refusing it and an image
   * the reader is still entitled to breaks. A cache entry must never outlive
   * the credential that fetched it.
   */
  it("caches a protected delivery no longer than its credential lives", async () => {
    const feed = await get(`/api/v1/groups/${secretG.slug}/posts`, memberS);
    const url = signedUrlIn(feed.body)!;
    expect(url).toBeTypeOf("string");
    const exp = Number(/[?&]exp=(\d+)/.exec(url)![1]);

    const bytes = await get(url, memberS);
    expect(bytes.statusCode, bytes.body).toBe(200);
    const control = String(bytes.headers["cache-control"]);
    expect(control, "protected bytes stay out of every shared cache").toMatch(
      /^private,/,
    );
    const maxAge = Number(/max-age=(\d+)/.exec(control)![1]);
    const remaining = exp - Math.floor(Date.now() / 1000);
    expect(maxAge, "cached for something").toBeGreaterThanOrEqual(0);
    expect(
      maxAge,
      "…but strictly less than the life of the signature that fetched it",
    ).toBeLessThan(remaining);
  });

  /**
   * THE STAMPEDE QUESTION, ANSWERED AT THE PRODUCTION WINDOW
   * These are arithmetic, not HTTP, and they are the proof that the fix is not
   * "every client re-fetches on the hour". They run against
   * MEDIA_SIGNED_WINDOW_SECONDS = 3600 — the production default — over a
   * thousand distinct tokens, which is the population the synchronised version
   * would move as one.
   */
  describe("the refresh instants", () => {
    const HOUR = 3600;
    /**
     * A THOUSAND CLIENTS HOLDING A THOUSAND DIFFERENT DOCUMENTS, all minted in
     * the SAME window — which is the population the synchronised version of
     * this fix would move as one. The URLs are real: `mediaDeadline`
     * verifies the signature before it will accept a deadline from one.
     */
    const sample = (n: number): { token: string; exp: number }[] =>
      Array.from({ length: n }, (_, i) => {
        const url = mediaUrlV1(i + 1, "full", false);
        return {
          exp: Number(/exp=(\d+)/.exec(url)![1]),
          token: stateWithMedia(stateOfParts("feed", i, "newest"), [{ url }]),
        };
      });

    beforeAll(() => {
      process.env.MEDIA_SIGNED_WINDOW_SECONDS = String(HOUR);
      resetConfig();
    });
    afterAll(() => {
      process.env.MEDIA_SIGNED_WINDOW_SECONDS = String(WINDOW);
      resetConfig();
    });

    it("are never after the payload's expiry, and never within 450s of it", () => {
      for (const { token, exp } of sample(1000)) {
        const at = stateRefreshAt(token)!;
        expect(at, token).toBeLessThanOrEqual(exp - Math.floor(HOUR / 8));
        expect(at, token).toBeGreaterThan(exp - HOUR);
      }
    });

    it("do not land on the hour together — they spread across the window", () => {
      const instants = sample(1000).map((s) => stateRefreshAt(s.token)!);
      const distinct = new Set(instants);
      // The synchronised fix would give exactly one value for all thousand.
      expect(distinct.size).toBeGreaterThan(800);
      const spread = Math.max(...instants) - Math.min(...instants);
      expect(spread).toBeGreaterThan(HOUR / 2);
    });

    /**
     * AT MOST ONE FULL RE-READ PER CLIENT PER WINDOW. The refresh instant is
     * always in a LATER window than the one that minted the payload, so the
     * document handed back at the refresh carries a strictly later `exp` and
     * a strictly later refresh instant. Without the `lead <= window - 1`
     * ceiling this loops: re-read, get the same window's `exp` back, be due
     * again immediately, for the rest of the hour.
     */
    it("advance by a whole window each time, so a refresh never re-arms", () => {
      for (const { token, exp } of sample(200)) {
        const at = stateRefreshAt(token)!;
        const next = signatureExpiry(at * 1000);
        expect(next, "the re-read mints a later expiry").toBeGreaterThan(exp);
      }
    });

    /** A payload naming NO media at all has nothing that can be taken away. */
    it("are absent for a payload with no media address in it", () => {
      const plain = stateOfParts("feed", 1, "newest");
      expect(stateWithMedia(plain, [{ title: "ingen billeder her" }])).toBe(plain);
      expect(stateRefreshAt(plain)).toBeNull();
    });

    /**
     * OSO-415 — A PUBLIC-TIER PAYLOAD IS NOT A PAYLOAD THAT NEVER DIES
     * Until this fix, a bare `/api/v1/media/<id>/<variant>` produced a token
     * with no suffix, and `stateHit` read no suffix as "never expires". Flip
     * the group that owns those bytes from public to secret and every one of
     * those URLs starts 404ing — the upload is protected tier now and the
     * unsigned path is refused — while NOBODY POSTS, so no content mark moves,
     * so the 1 Hz poll answers `unchanged` with the same token forever and the
     * client renders broken images until something unrelated touches the feed.
     * Proved live during the batch-6 review with
     * `MEDIA_PUBLIC_CACHE_TTL_SECONDS=0` and recorded as known-open in
     * `3e989fc`.
     *
     * Without the fix `stateWithMedia` returns `plain` here, `stateRefreshAt`
     * is `null`, and the last assertion — the one that matters — is `true`
     * forever.
     */
    it("bound a public-tier payload at all: its TIER can be revoked", () => {
      const content = stateOfParts("groupPosts", 42, "newest");
      const token = stateWithMedia(content, [
        { url: `${MEDIA_V1_PREFIX}/7/full` },
      ]);
      const now = Date.now();

      expect(token, "a public-tier payload carries a deadline too").not.toBe(
        content,
      );
      const at = stateRefreshAt(token);
      expect(at).not.toBeNull();

      // It is still fresh right now — this must not turn the poll off.
      expect(stateHit(token, content, now)).toBe(true);
      // …and it is NOT fresh a moment past its refresh instant, even though
      // nothing about the CONTENT has changed.
      expect(stateHit(token, content, (at! + 1) * 1000)).toBe(false);

      /**
       * THE BOUND, STATED AS THE ARITHMETIC ACTUALLY GIVES IT. It is not "one
       * window": `signatureExpiry()` is up to TWO windows out and
       * `refreshLead` subtracts at least `window/8`, so the worst case is
       * `2W - W/8` — 6750 s, an hour and fifty-two minutes at the 3600 s
       * default. A bound where there was none, not a repair.
       */
      expect(at! * 1000 - now).toBeLessThanOrEqual((2 * HOUR - HOUR / 8) * 1000);
    });

    /**
     * AND A FORGED ONE SETS NO DEADLINE EITHER. A post body is
     * attacker-controlled text. If any credential-SHAPED string in the
     * document could set the deadline, a member could paste an expired one
     * into a post and every viewer of that feed would poll at 1 Hz with a
     * token that misses every time — the conditional read turned off for
     * everybody, by anybody. Only a URL this service minted counts.
     */
    it("cannot be set by a credential-shaped string in a post body", () => {
      const plain = stateOfParts("feed", 2, "newest");
      const injected = [
        { bodyHtml: `<a href="${MEDIA_V1_PREFIX}/9/full?exp=1&sig=AAAA">se</a>` },
      ];
      expect(stateWithMedia(plain, injected)).toBe(plain);

      // …while the real thing beside it still does. Compared at the DEADLINE
      // rather than at the refresh instant: `stateWithMedia` mints an
      // anti-stampede nonce, so two calls never produce the same token.
      const real = mediaUrlV1(4, "full", false);
      const both = [...injected, { url: real }];
      expect(mediaDeadline(both)).toBe(mediaDeadline([{ url: real }]));
    });

    /**
     * A MALFORMED CREDENTIAL IS A DIFFERENT CASE FROM A FORGED ONE
     * The credential group in `MEDIA_URL_PATTERN` is OPTIONAL, so a string
     * that fails it as a whole matches as a BARE PATH and reaches the
     * public-tier arm — it does not reach `verifyMediaSignature` at all. Four
     * shapes do that, and a post body is attacker-controlled text, so pin
     * them: this is what `mediaDeadline`'s comment promises.
     *
     * The bound is what makes it harmless: the public arm only ever yields
     * `signatureExpiry()`, the LATEST deadline anything here can have, and
     * `take` keeps the MINIMUM — so a pasted string can add a deadline to a
     * document that had none, and can never shorten a real one.
     */
    it("let a MALFORMED credential reach the public arm, at the maximum only", () => {
      const bare = `${MEDIA_V1_PREFIX}/9/full`;
      const malformed = [
        { bodyHtml: `${bare}?exp=abc&sig=AAAA` },
        { bodyHtml: `${bare}?exp=1000&sig=` },
        { bodyHtml: `${bare}?exp=1000&amp;sig=AAAA` },
        { bodyHtml: `${bare}?exp=${"1".repeat(16)}&sig=AAAA` },
      ];
      for (const one of malformed) {
        expect(mediaDeadline([one]), one.bodyHtml).toBe(signatureExpiry());
      }

      const real = mediaUrlV1(4, "full", false);
      expect(
        mediaDeadline([...malformed, { url: real }]),
        "and none of them shortens the deadline a real URL imposes",
      ).toBe(mediaDeadline([{ url: real }]));
    });

    /**
     * A THOUSAND CLIENTS HOLDING THE **SAME** DOCUMENT ALSO SPREAD
     * The sibling test above gives every client a different document, which
     * `refreshLead` spreads because it hashes the token. That is not the
     * widest case. `GET /groups/{ref}/posts` fingerprints
     * `request.viewer.id ?? 0`, so EVERY anonymous viewer of a public group
     * shares one content state, and `signatureExpiry()` is rounded to the
     * window, so they share the `exp` too. Without the nonce
     * `stateWithMedia` mints they would share the whole token — one refresh
     * instant for the entire anonymous readership, once per window, which is
     * the synchronised stampede `src/http/state.ts` exists to refuse.
     *
     * Remove the nonce and this collapses to a single distinct instant.
     */
    it("spread even when every client holds a BYTE-IDENTICAL document", () => {
      const content = stateOfParts("groupPosts", 42, "newest", 0);
      const document = [{ url: `${MEDIA_V1_PREFIX}/7/full` }];
      const instants = Array.from(
        { length: 1000 },
        () => stateRefreshAt(stateWithMedia(content, document))!,
      );

      const distinct = new Set(instants);
      /**
       * 800 IS A FLOOR, NOT THE EXPECTATION, and the gap between them is the
       * whole margin this assertion has. `refreshLead` has 3150 values at the
       * production window (450..3599), so 1000 draws collide down to
       * `3150 * (1 - e^(-1000/3150))` = ~857 distinct, sd ~11 — 800 sits ~5
       * sigma below it. The failure it is really watching for is the
       * NONCE-LESS one, which gives exactly 1.
       */
      expect(
        distinct.size,
        "expected ~857 (3150 instants, 1000 draws, sd ~11); no nonce gives 1",
      ).toBeGreaterThan(800);
      expect(Math.max(...instants) - Math.min(...instants)).toBeGreaterThan(
        HOUR / 2,
      );
    });

    /**
     * A PAYLOAD-HASHED READ TAKES NO PUBLIC-TIER DEADLINE — AND STILL TAKES
     * ITS SIGNED ONE
     * `GET /me`, `GET /notifications` and `GET /broadcasts/{id}` hash the
     * document they publish, and no public URL in one can die while that hash
     * holds still — see the two arguments in `src/http/state.ts`. The signed
     * arm is NOT exempt, and cannot be: `canonicalJson` redacts the credential
     * precisely so that re-minting it does not move the hash, which means the
     * hash cannot see that clock either.
     */
    it("charge a payload-hashed read for signed media only", () => {
      const content = stateOfParts("me", 1);
      const avatarOnly = { avatar: { small: `${MEDIA_V1_PREFIX}/7/s48` } };

      expect(
        stateWithMedia(content, avatarOnly, { hashesTheDocument: true }),
        "its own hash already watches the tier under that address",
      ).toBe(content);
      expect(
        stateWithMedia(content, avatarOnly),
        "…while a fingerprint-state read, which cannot, still gets a deadline",
      ).not.toBe(content);

      const signed = { url: mediaUrlV1(11, "full", false) };
      expect(
        stateRefreshAt(
          stateWithMedia(content, signed, { hashesTheDocument: true }),
        ),
        "a credential's own expiry is invisible to the hash, so it still counts",
      ).not.toBeNull();
    });

    /**
     * AND THE CREDENTIAL IS NOT IN THE CONTENT HASH. Re-minting a signature
     * must not move the hash — that was the accidental clock on `GET /me` and
     * `GET /notifications`, which hash the whole document — while the media
     * ADDRESS must still be in it, or an attachment appearing moves nothing.
     */
    it("ignore the signature but not the address", () => {
      const a = [{ url: `${MEDIA_V1_PREFIX}/7/full?exp=1000&sig=aaa` }];
      const b = [{ url: `${MEDIA_V1_PREFIX}/7/full?exp=9999&sig=bbb` }];
      const c = [{ url: `${MEDIA_V1_PREFIX}/8/full?exp=1000&sig=aaa` }];
      expect(stateOfPayload(a)).toBe(stateOfPayload(b));
      expect(stateOfPayload(a)).not.toBe(stateOfPayload(c));
    });
  });
});

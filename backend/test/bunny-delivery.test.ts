import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../src/config.ts";
import { buildServer } from "../src/server.ts";
import { bunnyMediaUrl } from "../src/modules/media/sign-url.ts";
import { RecordingQueue, setJobQueue } from "../src/modules/notifications/queue.ts";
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
import { signIn } from "./groups-factories.ts";

/**
 * BUNNY VIDEO DELIVERY — OSO-645 V7, fase 2 (OSO-653)
 *
 * The playlist proxy and the MP4/poster arms, with the Bunny CDN stubbed at
 * `global.fetch` — the proxy fetches two small text files and rewrites them, so
 * the interesting behaviour (the rewrite, the authorization, the token) is all
 * exercised with no network. The segments themselves never touch the API, so
 * the test asserts the URLs they are rewritten to, not their bytes.
 */

const CDN_HOST = "vz-test.b-cdn.net";
const CLIENT = { "x-theta-client": "theta-test/1.0" };

let app: FastifyInstance;
let owner: SeededUser;
let publicGroup: SeededGroup;
let secretGroup: SeededGroup;

const MASTER = [
  "#EXTM3U",
  "#EXT-X-VERSION:3",
  '#EXT-X-MEDIA:TYPE=AUDIO,GROUP-ID="aud",NAME="da",URI="audio/da.m3u8"',
  "#EXT-X-STREAM-INF:BANDWIDTH=591824,RESOLUTION=640x360",
  "360p/video.m3u8",
  "#EXT-X-STREAM-INF:BANDWIDTH=3923560,RESOLUTION=1280x720",
  "720p/video.m3u8",
  "",
].join("\n");

const CHILD = [
  "#EXTM3U",
  "#EXT-X-TARGETDURATION:6",
  "#EXT-X-MAP:URI=\"init.mp4\"",
  "#EXTINF:6.0,",
  "video0.ts",
  "#EXTINF:6.0,",
  "video1.ts",
  "#EXT-X-ENDLIST",
  "",
].join("\n");

beforeAll(async () => {
  process.env.VIDEO_HOST = "bunny";
  process.env.BUNNY_LIBRARY_ID = "748221";
  process.env.BUNNY_STREAM_API_KEY = "stream-key";
  process.env.BUNNY_READONLY_API_KEY = "readonly-key";
  process.env.BUNNY_CDN_HOST = CDN_HOST;
  process.env.BUNNY_TOKEN_KEY = "token-key";
  resetConfig();

  // Stub the CDN. Any request to the pull-zone host answers the canned playlist
  // for the two files the proxy fetches; a bad/absent token still "succeeds"
  // here because the token is the CDN's concern, not the proxy's — what we
  // assert is that the proxy SIGNED the URL, below.
  vi.stubGlobal("fetch", async (input: string | URL) => {
    const url = typeof input === "string" ? input : input.toString();
    if (!url.includes(CDN_HOST)) throw new Error(`unexpected fetch: ${url}`);
    const body = url.includes("playlist.m3u8") ? MASTER : CHILD;
    return new Response(body, { status: 200 });
  });

  setJobQueue(new RecordingQueue());
  app = await buildServer();
  owner = await createUser({ name: "Seer" });
  publicGroup = await createGroup({ privacyLevel: "public_group", slug: uniq("pub") });
  secretGroup = await createGroup({ privacyLevel: "secret_group", slug: uniq("sec") });
  await createMembership(owner.id, publicGroup.id);
  await createMembership(owner.id, secretGroup.id);
});

afterAll(async () => {
  vi.unstubAllGlobals();
  await app.close();
  await closeFactories();
  for (const k of [
    "VIDEO_HOST", "BUNNY_LIBRARY_ID", "BUNNY_STREAM_API_KEY",
    "BUNNY_READONLY_API_KEY", "BUNNY_CDN_HOST", "BUNNY_TOKEN_KEY",
  ]) delete process.env[k];
  resetConfig();
});

/** A ready bunny video attached to a post in `group`. Returns {id, guid, postId}. */
async function seedBunnyVideo(
  group: SeededGroup,
  ready = true,
  dims: { width: number; height: number } = { width: 1080, height: 1920 },
) {
  const guid = uniq("guid");
  const rows = await admin<{ id: string }[]>`
    INSERT INTO uploads
      (user_id, sha1, original_filename, url, extension, content_type,
       filesize, width, height, duration_seconds, scope_type, scope_id, status,
       host, external_id)
    VALUES
      (${owner.id}, ${uniq("sha")}, 'v.mov', ${`bunny://${guid}`}, 'mov',
       'video/mp4', 1024, ${ready ? dims.width : null}, ${ready ? dims.height : null},
       ${ready ? 83 : null}, 'group', ${group.id}, ${ready ? "ready" : "processing"},
       'bunny', ${guid})
    RETURNING id`;
  const id = Number(rows[0]!.id);
  const res = await app.inject({
    method: "POST",
    url: `/api/v1/groups/${group.slug}/posts`,
    headers: { ...CLIENT, cookie: await cookie(owner), "idempotency-key": uniq("key") },
    payload: { bodyMarkdown: "video", attachments: [{ uploadId: id }] },
  });
  expect(res.statusCode).toBe(201);
  return { id, guid, postId: res.json().data.id as number };
}

const cookieCache: Record<number, string> = {};
async function cookie(user: SeededUser): Promise<string> {
  return (cookieCache[user.id] ??= await signIn(user.id));
}

function get(url: string, signedIn = false) {
  return app.inject({
    method: "GET",
    url,
    headers: signedIn ? { ...CLIENT, cookie: cookieCache[owner.id]! } : {},
  });
}

/* the playlist proxy */

describe("GET /media/:id/hls (master)", () => {
  it("rewrites child playlists back to the API, carrying the signature", async () => {
    const { id } = await seedBunnyVideo(publicGroup);
    const signed = bunnyMediaUrl(id, "hls", true); // public group → unsigned path
    const res = await get(signed);
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toContain("mpegurl");
    // Each child URI now points back at this API's child route.
    expect(res.body).toContain(`/api/v1/media/${id}/hls/360p/video.m3u8`);
    expect(res.body).toContain(`/api/v1/media/${id}/hls/720p/video.m3u8`);
    // …and not the raw relative name any more.
    expect(res.body).not.toMatch(/^360p\/video\.m3u8$/m);
    // A child playlist named in a tag URI (a split audio rendition) is proxied
    // too, not left relative to 404 against the master's API path.
    expect(res.body).toContain(`URI="/api/v1/media/${id}/hls/audio/da.m3u8`);
  });

  it("404s a bad signature on a protected video", async () => {
    const { id } = await seedBunnyVideo(secretGroup);
    const good = bunnyMediaUrl(id, "hls", false);
    const tampered = good.replace(/sig=[^&]+/, "sig=AAAAAAAAAAAAAAAA");
    expect((await get(tampered)).statusCode).toBe(404);
    // The correctly-signed URL works.
    expect((await get(good)).statusCode).toBe(200);
  });

  it("404s a local (non-bunny) upload", async () => {
    const rows = await admin<{ id: string }[]>`
      INSERT INTO uploads
        (user_id, sha1, original_filename, url, extension, content_type,
         filesize, scope_type, scope_id, status, host)
      VALUES (${owner.id}, ${uniq("sha")}, 'v.mp4',
        ${`/uploads/default/original/1X/${uniq("s")}.mp4`}, 'mp4', 'video/mp4',
        1024, 'group', ${publicGroup.id}, 'ready', 'local')
      RETURNING id`;
    const id = Number(rows[0]!.id);
    expect((await get(bunnyMediaUrl(id, "hls", true))).statusCode).toBe(404);
  });

  it("404s a processing bunny video (nothing on the CDN yet)", async () => {
    const { id } = await seedBunnyVideo(publicGroup, false);
    // Author-signed request still 404s: the delivery route requires `ready`.
    expect((await get(bunnyMediaUrl(id, "hls", false))).statusCode).toBe(404);
  });
});

describe("GET /media/:id/hls/* (child)", () => {
  it("rewrites every segment to an absolute, token-signed CDN URL", async () => {
    const { id, guid } = await seedBunnyVideo(publicGroup);
    const res = await get(`/api/v1/media/${id}/hls/360p/video.m3u8`);
    expect(res.statusCode).toBe(200);
    // Segments are absolute CDN URLs under the video's directory, each with a token.
    expect(res.body).toContain(`https://${CDN_HOST}/${guid}/360p/video0.ts?token=`);
    expect(res.body).toContain(`https://${CDN_HOST}/${guid}/360p/video1.ts?token=`);
    // The init segment named in #EXT-X-MAP is signed too.
    expect(res.body).toMatch(
      new RegExp(`#EXT-X-MAP:URI="https://${CDN_HOST}/${guid}/360p/init\\.mp4\\?token=`),
    );
    // token_path scopes the whole directory (the Phase 0 finding).
    expect(res.body).toContain(`token_path=${encodeURIComponent(`/${guid}/`)}`);
  });
});

/* the mp4 + poster arms */

describe("the MP4 and poster arms", () => {
  it("302s the MP4 fallback to the top rendition the source reached", async () => {
    // seedBunnyVideo is 1080x1920 (short edge 1080) → play_1080p.mp4.
    const { id, guid } = await seedBunnyVideo(publicGroup);
    const res = await get(bunnyMediaUrl(id, "mp4", true));
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain(`https://${CDN_HOST}/${guid}/play_1080p.mp4?token=`);
  });

  it("picks a lower rung for a sub-720p source (Bunny does not upscale)", async () => {
    // A 480x854 clip: short edge 480 → the 360p rung is the highest that exists.
    const { id, guid } = await seedBunnyVideo(publicGroup, true, { width: 480, height: 854 });
    const res = await get(bunnyMediaUrl(id, "mp4", true));
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain(`https://${CDN_HOST}/${guid}/play_360p.mp4?token=`);
  });

  it("302s the poster to the signed CDN thumbnail", async () => {
    const { id, guid } = await seedBunnyVideo(publicGroup);
    const res = await get(bunnyMediaUrl(id, "poster", true));
    expect(res.statusCode).toBe(302);
    expect(res.headers.location).toContain(`https://${CDN_HOST}/${guid}/thumbnail.jpg?token=`);
  });
});

/* the serializer */

describe("the post serializer", () => {
  it("gives a bunny video attachment hlsUrl + an MP4 url + a poster", async () => {
    const { postId } = await seedBunnyVideo(publicGroup);
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/posts/${postId}`,
      headers: { ...CLIENT, cookie: cookieCache[owner.id]! },
    });
    expect(res.statusCode).toBe(200);
    const att = res.json().data.attachments[0];
    expect(att.hlsUrl).toContain(`/api/v1/media/${att.uploadId}/hls`);
    expect(att.url).toContain(`/api/v1/media/${att.uploadId}/mp4`);
    expect(att.posterUrl).toContain(`/api/v1/media/${att.uploadId}/poster.jpg`);
    // OSO-1158: the length the poster shows before it plays.
    expect(att.durationSeconds).toBe(83);
  });

  it("sends durationSeconds null for a video still processing", async () => {
    const { postId } = await seedBunnyVideo(publicGroup, false);
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/posts/${postId}`,
      headers: { ...CLIENT, cookie: cookieCache[owner.id]! },
    });
    expect(res.statusCode).toBe(200);
    const att = res.json().data.attachments[0];
    expect(att.status).toBe("processing");
    expect(att.durationSeconds).toBeNull();
  });
});

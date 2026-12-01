import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { resetConfig } from "../src/config.ts";
import { notificationsRepo } from "../src/data/index.ts";
import { runPurgeExpiredDataJob } from "../src/modules/notifications/jobs.ts";
import { setBunnyApi, type BunnyApi } from "../src/modules/uploads/bunny.ts";
import {
  originalKey,
  posterKey,
  resetUploadStore,
  sourceKey,
  squareKey,
  stagingKey,
  uploadStore,
  urlForKey,
  variantKey,
} from "../src/modules/uploads/store.ts";
import { admin, closeFactories, createGroup, createPost, createUser, uniq } from "./factories.ts";
import { attachUpload, createCustomEmoji } from "./groups-factories.ts";

/**
 * THE FILE REAPER — OSO-701 (file half), inside `runPurgeExpiredDataJob`.
 *
 * A file nothing references is stamped the first night and deleted — row,
 * original, renditions, poster, Bunny video — once the stamp has passed. The
 * test that matters most is the one where it must NOT delete: two rows share
 * one stored file by sha1, and the bytes outlive the orphan while the other
 * row still uses them.
 */

const DAY = 86_400_000;
let root: string;
const deletedVideos: string[] = [];

const stubBunny: BunnyApi = {
  createVideo: async () => ({ guid: "unused" }),
  getVideo: async () => null,
  deleteVideo: async (guid) => {
    deletedVideos.push(guid);
    return true;
  },
};

/** The environment this file changes — put back as found: the suite is one process. */
const ENV: Record<string, string> = {
  UPLOADS_DRIVER: "local",
  BUNNY_LIBRARY_ID: "1",
  BUNNY_STREAM_API_KEY: "k",
  BUNNY_READONLY_API_KEY: "k",
  BUNNY_CDN_HOST: "vz-test.b-cdn.net",
  BUNNY_TOKEN_KEY: "k",
};
const saved: Record<string, string | undefined> = {};

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), "theta-reaper-"));
  for (const [name, value] of Object.entries({ ...ENV, UPLOADS_LOCAL_ROOT: root })) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  resetConfig();
  resetUploadStore();
  setBunnyApi(stubBunny);
});

beforeEach(async () => {
  await admin`DELETE FROM post_attachments`;
  await admin`DELETE FROM feedbacks`;
  await admin`DELETE FROM custom_emojis`;
  await admin`DELETE FROM uploads`;
  deletedVideos.length = 0;
});

afterAll(async () => {
  setBunnyApi(null);
  for (const [name, value] of Object.entries(saved)) {
    if (value === undefined) delete process.env[name];
    else process.env[name] = value;
  }
  resetConfig();
  resetUploadStore();
  await rm(root, { recursive: true, force: true });
  await notificationsRepo.closeSystemData();
  await closeFactories();
});

/** An upload row whose bytes (and a 512 px rendition) are really in the store. */
async function storedUpload(sha1 = uniq("sha"), extension = "jpg"): Promise<number> {
  const key = originalKey(sha1, extension);
  await uploadStore().put(key, Buffer.from("bytes"), null);
  await uploadStore().put(variantKey(sha1, 512, extension), Buffer.from("small"), null);
  const [row] = await admin<{ id: number }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, filesize)
    VALUES (${sha1}, 'x', ${urlForKey(key)}, ${extension}, 5)
    RETURNING id`;
  return Number(row!.id);
}

async function reapAfter(id: number): Promise<Date | null | undefined> {
  const rows = await admin<{ reap_after: Date | null }[]>`
    SELECT reap_after FROM uploads WHERE id = ${id}`;
  return rows[0]?.reap_after;
}

async function referenced(uploadId: number): Promise<void> {
  const author = await createUser();
  const group = await createGroup({ privacyLevel: "secret_group", slug: uniq("g") });
  const postId = await createPost({ groupId: group.id, authorId: author.id, bodyRaw: "x" });
  await attachUpload(postId, uploadId);
}

const later = (days: number) => new Date(Date.now() + days * DAY);

describe("the orphan-file reaper", () => {
  it("stamps an orphan the first night and deletes it, bytes and renditions, a month on", async () => {
    const sha1 = uniq("sha");
    const id = await storedUpload(sha1);

    const first = await runPurgeExpiredDataJob(new Date());
    expect(first).toMatchObject({ uploadsStamped: 1, uploadsReaped: 0 });
    const stamp = await reapAfter(id);
    expect(stamp!.getTime()).toBeGreaterThan(later(29).getTime());

    expect((await runPurgeExpiredDataJob(later(29))).uploadsReaped).toBe(0);

    const due = await runPurgeExpiredDataJob(later(31));
    expect(due).toMatchObject({ uploadsReaped: 1, filesDeleted: 1 });
    expect(await reapAfter(id)).toBeUndefined();
    expect(await uploadStore().exists(originalKey(sha1, "jpg"))).toBe(false);
    expect(await uploadStore().exists(variantKey(sha1, 512, "jpg"))).toBe(false);
  });

  it("deletes a cover's moved square, not only the centred one (OSO-1429)", async () => {
    const sha1 = uniq("sha");
    const id = await storedUpload(sha1);
    await admin`UPDATE uploads SET square_at = 20, reap_after = now() - interval '1 day' WHERE id = ${id}`;
    for (const side of [96, 192]) {
      await uploadStore().put(squareKey(sha1, side, 20, "jpg"), Buffer.from("sq"), null);
    }

    const result = await runPurgeExpiredDataJob(later(1));
    expect(result).toMatchObject({ uploadsReaped: 1, filesDeleted: 1 });
    expect(await uploadStore().exists(squareKey(sha1, 96, 20, "jpg"))).toBe(false);
    expect(await uploadStore().exists(squareKey(sha1, 192, 20, "jpg"))).toBe(false);
  });

  it("keeps the bytes while another row shares them, and never stamps a referenced row", async () => {
    const sha1 = uniq("sha");
    const orphan = await storedUpload(sha1);
    const live = await storedUpload(sha1);
    await referenced(live);
    await admin`UPDATE uploads SET reap_after = now() - interval '1 day' WHERE id = ${orphan}`;

    const result = await runPurgeExpiredDataJob(later(1));
    expect(result).toMatchObject({ uploadsReaped: 1, filesDeleted: 0 });
    expect(await reapAfter(orphan)).toBeUndefined();
    expect(await reapAfter(live)).toBeNull();
    expect(await uploadStore().exists(originalKey(sha1, "jpg"))).toBe(true);
  });

  it("un-stamps a row that is referenced again", async () => {
    const id = await storedUpload();
    await admin`UPDATE uploads SET reap_after = now() - interval '1 day' WHERE id = ${id}`;
    await referenced(id);

    expect((await runPurgeExpiredDataJob(later(1))).uploadsReaped).toBe(0);
    expect(await reapAfter(id)).toBeNull();
  });

  it("keeps a file a pre-0019 feedback row names by its bare path", async () => {
    const sha1 = uniq("sha");
    const id = await storedUpload(sha1);
    await admin`
      INSERT INTO feedbacks (message, voice_url)
      VALUES ('lyd', ${urlForKey(originalKey(sha1, "jpg"))})`;

    await runPurgeExpiredDataJob(later(60));
    expect(await reapAfter(id)).toBeNull();
  });

  /**
   * A custom emoji's image is still shown by text no FK sees — reactions'
   * `custom_emoji_url`, the `<img>` markdown wrote into a body — after its
   * `custom_emojis` row is hard-deleted. So it is never reaped.
   */
  it("never reaps a custom emoji's image, even after the emoji is deleted", async () => {
    const sha1 = uniq("sha");
    const id = await storedUpload(sha1, "png");
    const group = await createGroup({ slug: uniq("g") });
    await createCustomEmoji({ groupId: group.id, uploadId: id });
    await admin`DELETE FROM custom_emojis WHERE upload_id = ${id}`;

    await runPurgeExpiredDataJob(new Date());
    const result = await runPurgeExpiredDataJob(later(365));
    expect(result.uploadsReaped).toBe(0);
    const [row] = await admin<{ never: boolean }[]>`
      SELECT reap_after = 'infinity' AS never FROM uploads WHERE id = ${id}`;
    expect(row?.never).toBe(true);
    expect(await uploadStore().exists(originalKey(sha1, "png"))).toBe(true);
  });

  it("deletes the row first: a store that fails leaves only an orphan object", async () => {
    const id = await storedUpload();
    await admin`UPDATE uploads SET reap_after = now() - interval '1 day' WHERE id = ${id}`;
    const spy = vi.spyOn(uploadStore(), "delete").mockRejectedValueOnce(new Error("store down"));
    const quiet = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const result = await runPurgeExpiredDataJob(later(1));
      expect(result).toMatchObject({ uploadsReaped: 1, filesDeleted: 0 });
      expect(await reapAfter(id)).toBeUndefined();
    } finally {
      spy.mockRestore();
      quiet.mockRestore();
    }
  });

  it("deletes a video's kept original with its row, even while another row shares the MP4", async () => {
    const sha1 = uniq("sha");
    const orphan = await storedUpload(sha1, "mp4");
    const live = await storedUpload(sha1, "mp4");
    await referenced(live);
    for (const id of [orphan, live]) {
      await uploadStore().put(sourceKey(id), Buffer.from(`original ${id}`), null);
    }
    await admin`UPDATE uploads SET reap_after = now() - interval '1 day' WHERE id = ${orphan}`;

    expect((await runPurgeExpiredDataJob(later(1))).uploadsReaped).toBe(1);
    // OSO-1450: the original is the ROW's, so it goes with the row...
    expect(await uploadStore().exists(sourceKey(orphan))).toBe(false);
    // ...while the shared MP4 and the other row's original stay.
    expect(await uploadStore().exists(originalKey(sha1, "mp4"))).toBe(true);
    expect(await uploadStore().exists(sourceKey(live))).toBe(true);
  });

  it("deletes a lost upload's own staging object, though another row has the same sha1", async () => {
    const sha1 = uniq("sha");
    const live = await storedUpload(sha1, "mov");
    await referenced(live);
    // The same clip sent again; its job was lost and the sweep failed it,
    // leaving its per-upload staging object for the reaper.
    const staging = stagingKey(sha1, "mov", "0f0e0d0c-0000-4000-8000-000000000000");
    await uploadStore().put(staging, Buffer.from("member video"), null);
    const [row] = await admin<{ id: number }[]>`
      INSERT INTO uploads (sha1, original_filename, url, extension, filesize, status, reap_after)
      VALUES (${sha1}, 'x.mov', ${urlForKey(staging)}, 'mov', 12, 'failed', now() - interval '1 day')
      RETURNING id`;

    const result = await runPurgeExpiredDataJob(later(1));
    expect(result.uploadsReaped).toBe(1);
    expect(await reapAfter(Number(row!.id))).toBeUndefined();
    expect(await uploadStore().exists(staging)).toBe(false);
    // The live row's own bytes are untouched.
    expect(await uploadStore().exists(originalKey(sha1, "mov"))).toBe(true);
  });

  it("deletes a Bunny video with its row, and a video's poster with its file", async () => {
    const [bunnyRow] = await admin<{ id: number }[]>`
      INSERT INTO uploads (sha1, original_filename, url, extension, filesize, host,
                           external_id, reap_after)
      VALUES (${uniq("sha")}, 'v.mp4', 'bunny://guid-1', 'mp4', 5, 'bunny', 'guid-1',
              now() - interval '1 day')
      RETURNING id`;
    const sha1 = uniq("sha");
    const video = await storedUpload(sha1, "mp4");
    await uploadStore().put(posterKey(sha1), Buffer.from("still"), null);
    await admin`UPDATE uploads SET reap_after = now() - interval '1 day' WHERE id = ${video}`;

    const result = await runPurgeExpiredDataJob(later(1));
    expect(result).toMatchObject({ uploadsReaped: 2, bunnyVideosDeleted: 1, filesDeleted: 1 });
    expect(deletedVideos).toEqual(["guid-1"]);
    expect(await reapAfter(Number(bunnyRow!.id))).toBeUndefined();
    expect(await uploadStore().exists(posterKey(sha1))).toBe(false);
  });
});

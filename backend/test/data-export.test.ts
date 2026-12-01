import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import yauzl from "yauzl";
import { resetConfig } from "../src/config.ts";
import { notificationsRepo } from "../src/data/index.ts";
import { runDataExportJob, runExpireDataExportsJob } from "../src/modules/notifications/data-export.ts";
import { QUEUES } from "../src/modules/notifications/queue.ts";
import { originalKey, resetUploadStore, uploadStore, urlForKey } from "../src/modules/uploads/store.ts";
import { buildServer } from "../src/server.ts";
import { admin, closeFactories, createGroup, createMembership, createPost, createUser, uniq } from "./factories.ts";
import { as, createSignedInUser, signIn, type Session } from "./auth-helpers.ts";
import { installMailOutbox, restoreMailOutbox, type MailOutbox } from "./mail-helpers.ts";
import { insertSealedMessages } from "./dm-crypto-helpers.ts";

/**
 * DOWNLOAD DINE DATA — OSO-693.
 *
 * The routes (ask, list, download — and the refusals: one at a time, somebody
 * else's, expired), the job (what goes into the zip, and what must not; which
 * files, as the member chose — OSO-814), and the nightly clean-up (seven days,
 * and a deleted account's file).
 */

let app: FastifyInstance;
let outbox: MailOutbox;
let root: string;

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
  root = await mkdtemp(join(tmpdir(), "theta-export-test-"));
  for (const [name, value] of Object.entries({ ...ENV, UPLOADS_LOCAL_ROOT: root })) {
    saved[name] = process.env[name];
    process.env[name] = value;
  }
  resetConfig();
  resetUploadStore();
  app = await buildServer();
  await app.ready();
  outbox = installMailOutbox();
});

beforeEach(() => outbox.clear());

afterAll(async () => {
  restoreMailOutbox();
  await app.close();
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

const ask = (session: Session, key = uniq("idem-key"), payload?: object) =>
  as(app, session, { method: "POST", url: "/api/v1/me/data-exports", headers: { "idempotency-key": key }, ...(payload ? { payload } : {}) });

/** Every entry of a zip, as name → contents. */
function unzip(buffer: Buffer): Promise<Map<string, Buffer>> {
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buffer, { lazyEntries: true }, (err, zip) => {
      if (err || !zip) return reject(err);
      const out = new Map<string, Buffer>();
      zip.on("entry", (entry: yauzl.Entry) => {
        zip.openReadStream(entry, (e, stream) => {
          if (e || !stream) return reject(e);
          const chunks: Buffer[] = [];
          stream.on("data", (c: Buffer) => chunks.push(c));
          stream.on("end", () => {
            out.set(entry.fileName, Buffer.concat(chunks));
            zip.readEntry();
          });
        });
      });
      zip.on("end", () => resolve(out));
      zip.readEntry();
    });
  });
}

const json = (files: Map<string, Buffer>, name: string) => JSON.parse(files.get(name)!.toString("utf8"));

/** A file of the member's, with bytes really in the store. */
async function storedUpload(userId: number, filename: string, bytes: string): Promise<number> {
  const sha1 = uniq("sha");
  const key = originalKey(sha1, "jpg");
  await uploadStore().put(key, Buffer.from(bytes), "image/jpeg");
  const [row] = await admin<{ id: number }[]>`
    INSERT INTO uploads (user_id, sha1, original_filename, url, extension, content_type, filesize)
    VALUES (${userId}, ${sha1}, ${filename}, ${urlForKey(key)}, 'jpg', 'image/jpeg', ${bytes.length})
    RETURNING id`;
  return Number(row!.id);
}

async function exportRow(id: number) {
  const [row] = await admin<{ status: string; storage_key: string | null; user_id: number | null }[]>`
    SELECT status, storage_key, user_id FROM data_exports WHERE id = ${id}`;
  return row!;
}

describe("POST /api/v1/me/data-exports", () => {
  it("starts one export, enqueues the build, and refuses a second while it runs", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);

    const first = await ask(session);
    expect(first.statusCode).toBe(201);
    const created = first.json().data;
    expect(created).toMatchObject({
      status: "pending",
      filesize: null,
      expiresAt: null,
    });
    expect(outbox.queue.for(QUEUES.dataExport)).toEqual([{ exportId: created.id }]);

    const second = await ask(session);
    expect(second.statusCode).toBe(409);
    expect(outbox.queue.for(QUEUES.dataExport)).toHaveLength(1);
  });

  it("lets a member ask again once a build has been pending longer than the job may run (OSO-807)", async () => {
    const session = await signIn(app, (await createSignedInUser()).email);
    const lost = (await ask(session)).json().data.id;
    await admin`UPDATE data_exports SET requested_at = now() - interval '2 hours 1 minute' WHERE id = ${lost}`;

    // The settings page reads the list: it must offer the button again.
    const list = await as(app, session, { method: "GET", url: "/api/v1/me/data-exports" });
    expect(list.json().data[0]).toMatchObject({ id: lost, status: "failed" });

    const again = await ask(session);
    expect(again.statusCode).toBe(201);
    expect((await exportRow(lost)).status).toBe("failed");
    expect(outbox.queue.for(QUEUES.dataExport)).toEqual([{ exportId: lost }, { exportId: again.json().data.id }]);
  });

  it("replays a retry with the same key instead of refusing it", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    const first = await ask(session, "same-key-123");
    const again = await ask(session, "same-key-123");
    expect(again.statusCode).toBe(201);
    expect(again.json().data.id).toBe(first.json().data.id);
    expect(outbox.queue.for(QUEUES.dataExport)).toHaveLength(1);
  });

  it("keeps the member's choice of files, and never originals without videos", async () => {
    const session = await signIn(app, (await createSignedInUser()).email);
    const res = await ask(session, uniq("idem-key"), { include: { images: false, videos: false, videoOriginals: true } });
    expect(res.statusCode).toBe(201);
    const [row] = await admin<Record<string, boolean>[]>`
      SELECT include_images, include_videos, include_files, video_originals FROM data_exports WHERE id = ${res.json().data.id}`;
    expect(row).toEqual({ include_images: false, include_videos: false, include_files: true, video_originals: false });
  });

  it("refuses a choice it does not know", async () => {
    const session = await signIn(app, (await createSignedInUser()).email);
    expect((await ask(session, uniq("idem-key"), { include: { audio: false } })).statusCode).toBe(422);
  });

  it("needs a session", async () => {
    const res = await as(app, null, { method: "POST", url: "/api/v1/me/data-exports", headers: { "idempotency-key": "anon-key-123" } });
    expect(res.statusCode).toBe(401);
  });
});

describe("the export job", () => {
  it("zips everything that is the member's — in a group they left too — and nothing that is a key", async () => {
    const user = await createSignedInUser({ name: "Ada Eksport" });
    const other = await createUser({ name: "Bo Anden" });
    const session = await signIn(app, user.email);
    await admin`UPDATE users SET password_hash = 'argon2id-secret' WHERE id = ${user.id}`;

    const group = await createGroup({ name: "Haveforeningen", slug: uniq("g") });
    await createMembership(user.id, group.id);
    // OSO-1524: a public group they follow.
    const followed = await createGroup({ name: "Boykot USA", privacyLevel: "public_group", slug: uniq("g") });
    await admin`INSERT INTO group_follows (user_id, group_id) VALUES (${user.id}, ${followed.id})`;
    await createPost({ groupId: group.id, authorId: user.id, bodyRaw: "mit opslag" });
    // A group the member is no longer in: their post there is invisible to
    // their own viewer (RLS), and must be in the export anyway.
    const left = await createGroup({ privacyLevel: "secret_group", slug: uniq("g") });
    await createMembership(other.id, left.id, { role: "admin" });
    await createPost({ groupId: left.id, authorId: user.id, bodyRaw: "glemt opslag" });

    const [conv] = await admin<{ id: number }[]>`
      INSERT INTO conversations (created_by_id) VALUES (${user.id}) RETURNING id`;
    await admin`
      INSERT INTO conversation_participants (conversation_id, user_id, state)
      VALUES (${conv!.id}, ${user.id}, 'accepted'), (${conv!.id}, ${other.id}, 'accepted')`;
    await insertSealedMessages(Number(conv!.id), [
      { seq: 1, authorId: user.id, bodyRaw: "hej Bo", bodyHtml: "<p>hej Bo</p>" },
      { seq: 2, authorId: other.id, bodyRaw: "hej Ada", bodyHtml: "<p>hej Ada</p>" },
      { seq: 3, authorId: other.id, bodyRaw: "ikke sendt endnu", bodyHtml: "<p>x</p>", publishedAt: null },
    ]);
    await admin`INSERT INTO feedbacks (user_id, message) VALUES (${user.id}, 'appen er god')`;
    await admin`INSERT INTO user_features (user_id, feature, enabled) VALUES (${user.id}, 'news', true)`;
    await admin`
      INSERT INTO user_profiles (user_id, links) VALUES (${user.id}, '[{"url": "https://eksempel.dk/", "label": "Min side"}]')
      ON CONFLICT (user_id) DO UPDATE SET links = EXCLUDED.links`;

    const photo = await storedUpload(user.id, "ferie.jpg", "JPEGBYTES");
    const [video] = await admin<{ id: number }[]>`
      INSERT INTO uploads (user_id, sha1, original_filename, url, extension, content_type, filesize, host, external_id)
      VALUES (${user.id}, ${uniq("sha")}, 'klip.mov', 'bunny://guid-1', 'mov', 'video/quicktime', 10, 'bunny', 'guid-1')
      RETURNING id`;
    // Bunny will not hand over this original: the rest must still ship.
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("nope", { status: 403 }));

    const exportId = (await ask(session)).json().data.id;
    try {
      expect(await runDataExportJob({ exportId })).toEqual({ status: "ready" });
    } finally {
      fetchSpy.mockRestore();
    }

    const row = await exportRow(exportId);
    expect(row.status).toBe("ready");
    const mail = outbox.ofKind("data_export_ready");
    expect(mail.map((m) => m.to)).toEqual([user.email]);
    expect(mail[0]!.text).toContain("/indstillinger/privatliv");

    const download = await as(app, session, { method: "GET", url: `/api/v1/me/data-exports/${exportId}/download` });
    expect(download.statusCode).toBe(200);
    expect(download.headers["content-type"]).toBe("application/zip");
    expect(download.headers["content-disposition"]).toMatch(/^attachment; filename="theta-data-\d{4}-\d{2}-\d{2}\.zip"$/);
    expect(download.headers["cache-control"]).toBe("private, no-store");
    const files = await unzip(download.rawPayload);

    expect(files.has("LAES-MIG.txt")).toBe(true);
    const konto = json(files, "konto.json");
    expect(konto.account.email).toBe(user.email);
    expect(konto.account).not.toHaveProperty("password_hash");
    expect(files.get("konto.json")!.toString()).not.toContain("argon2id-secret");
    expect(json(files, "sessioner.json")[0]).not.toHaveProperty("token_hash");
    expect(konto.profile.links).toEqual([{ url: "https://eksempel.dk/", label: "Min side" }]);
    expect(konto.profile.dm_shared_groups_only).toBe(false);
    expect(konto.experiments).toEqual([
      { feature: "news", enabled: true, optedIn: false, updatedAt: expect.any(String) },
    ]);

    expect(json(files, "opslag.json").map((p: { body: string }) => p.body).sort()).toEqual(["glemt opslag", "mit opslag"]);
    expect(json(files, "grupper.json").map((g: { group: string }) => g.group)).toEqual(["Haveforeningen"]);
    expect(json(files, "foelger.json")).toEqual([
      { group: "Boykot USA", groupId: expect.any(Number), followedAt: expect.any(String), lastVisitedAt: null },
    ]);
    expect(json(files, "feedback.json")[0].message).toBe("appen er god");

    // The whole conversation, both sides — but not a message nobody has been sent.
    const [conversation] = json(files, "beskeder.json");
    expect(conversation.messages.map((m: { body: string; you: boolean }) => [m.body, m.you])).toEqual([
      ["hej Bo", true],
      ["hej Ada", false],
    ]);

    expect(files.get(`filer/${photo}-ferie.jpg`)!.toString()).toBe("JPEGBYTES");
    const index = json(files, "filer.json");
    expect(index.find((f: { file: number }) => f.file === photo).path).toBe(`filer/${photo}-ferie.jpg`);
    expect(index.find((f: { file: number }) => f.file === Number(video!.id))).toMatchObject({ path: null, missing: expect.any(String) });
  });

  /**
   * DM TEXT IS SEALED AT REST (DM encryption), and the export is the member's
   * copy of what they could READ — the words, never a `dm1.` string. Written
   * through the real routes, so every value below is ciphertext in the table.
   */
  it("carries the words of a sealed conversation: its name, every body, the notification excerpt", async () => {
    const user = await createSignedInUser({ name: "Asta Eksport" });
    const other = await createSignedInUser({ name: "Bent Anden" });
    const third = await createUser({ name: "Cilla Tredje" }); // only a group thread can be named
    const group = await createGroup({ slug: uniq("g") });
    for (const member of [user, other, third]) await createMembership(member.id, group.id);
    const session = await signIn(app, user.email);
    const otherSession = await signIn(app, other.email);
    const post = (who: Session, url: string, payload: object) =>
      as(app, who, { method: "POST", url, headers: { "idempotency-key": uniq("idem") }, payload });

    const started = await post(session, "/api/v1/conversations", {
      recipientUserIds: [other.id, third.id],
      bodyMarkdown: "Hemmelig plan for loppemarkedet",
    });
    expect(started.statusCode, started.body).toBe(201);
    const conversationId = Number(started.json().data.id);
    const replied = await post(otherSession, `/api/v1/conversations/${conversationId}/messages`, {
      bodyMarkdown: "Jeg tager boden med",
    });
    expect(replied.statusCode, replied.body).toBe(201);
    const renamed = await as(app, session, {
      method: "PATCH",
      url: `/api/v1/conversations/${conversationId}`,
      payload: { name: "Loppeholdet" },
    });
    expect(renamed.statusCode, renamed.body).toBe(200);

    const [stored] = await admin<{ name: string }[]>`SELECT name FROM conversations WHERE id = ${conversationId}`;
    expect(stored!.name).toMatch(/^dm1\./); // the test is not vacuous

    const exportId = (await ask(session)).json().data.id;
    expect(await runDataExportJob({ exportId })).toEqual({ status: "ready" });
    const download = await as(app, session, { method: "GET", url: `/api/v1/me/data-exports/${exportId}/download` });
    const files = await unzip(download.rawPayload);

    const conversation = json(files, "beskeder.json").find(
      (c: { conversation: number }) => Number(c.conversation) === conversationId,
    );
    expect(conversation.name).toBe("Loppeholdet");
    const bodies = conversation.messages
      .filter((m: { kind: string }) => m.kind === "regular")
      .map((m: { body: string }) => m.body);
    expect(bodies).toEqual(["Hemmelig plan for loppemarkedet", "Jeg tager boden med"]);
    const excerpts = json(files, "notifikationer.json")
      .filter((n: { type: number }) => n.type === 1016)
      .map((n: { data: { excerpt?: string } }) => n.data.excerpt);
    expect(excerpts).toContain("Jeg tager boden med");
    for (const name of ["beskeder.json", "notifikationer.json"]) {
      expect(files.get(name)!.toString(), name).not.toContain("dm1.");
    }
  });

  it("exports only what the member could read: nothing after leaving, no request they never accepted", async () => {
    const user = await createSignedInUser();
    const other = await createUser({ name: "Cai" });
    const session = await signIn(app, user.email);

    // Left a week ago: what was said before is theirs to have, what came after is not.
    const [left] = await admin<{ id: number }[]>`
      INSERT INTO conversations (created_by_id) VALUES (${other.id}) RETURNING id`;
    await admin`
      INSERT INTO conversation_participants (conversation_id, user_id, state, left_at)
      VALUES (${left!.id}, ${user.id}, 'left', now() - interval '7 days'), (${left!.id}, ${other.id}, 'accepted', NULL)`;
    const ago = (ms: number) => new Date(Date.now() - ms);
    const DAY = 86_400_000;
    await insertSealedMessages(Number(left!.id), [
      { seq: 1, authorId: other.id, bodyRaw: "før", bodyHtml: "<p>før</p>", publishedAt: ago(8 * DAY) },
      { seq: 2, authorId: user.id, bodyRaw: "farvel", bodyHtml: "<p>farvel</p>", publishedAt: ago(7 * DAY + 60_000) },
      { seq: 3, authorId: other.id, bodyRaw: "efter", bodyHtml: "<p>efter</p>", publishedAt: ago(DAY) },
    ]);

    // A request never accepted: its text was never shown to them.
    const [request] = await admin<{ id: number }[]>`
      INSERT INTO conversations (created_by_id) VALUES (${other.id}) RETURNING id`;
    await admin`
      INSERT INTO conversation_participants (conversation_id, user_id, state)
      VALUES (${request!.id}, ${user.id}, 'declined'), (${request!.id}, ${other.id}, 'accepted')`;
    await insertSealedMessages(Number(request!.id), [
      { seq: 1, authorId: other.id, bodyRaw: "anmodning", bodyHtml: "<p>anmodning</p>" },
    ]);

    const exportId = (await ask(session)).json().data.id;
    await runDataExportJob({ exportId });
    const files = await unzip(
      (await as(app, session, { method: "GET", url: `/api/v1/me/data-exports/${exportId}/download` })).rawPayload,
    );
    const byId = new Map(json(files, "beskeder.json").map((c: { conversation: number }) => [Number(c.conversation), c]));
    const bodies = (id: number) => (byId.get(id) as { messages: { body: string }[] }).messages.map((m) => m.body);
    expect(bodies(Number(left!.id))).toEqual(["før", "farvel"]);
    expect(bodies(Number(request!.id))).toEqual([]);
  });

  it("replaces an older ready export once a new one is built", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    const first = (await ask(session)).json().data.id;
    await runDataExportJob({ exportId: first });
    const firstKey = (await exportRow(first)).storage_key!;

    const second = (await ask(session)).json().data.id;
    await runDataExportJob({ exportId: second });

    expect(await exportRow(first)).toMatchObject({ status: "expired", storage_key: null });
    expect(await uploadStore().exists(firstKey)).toBe(false);
    const gone = await as(app, session, { method: "GET", url: `/api/v1/me/data-exports/${first}/download` });
    expect(gone.statusCode).toBe(410);
    const list = await as(app, session, { method: "GET", url: "/api/v1/me/data-exports" });
    expect(list.json().data.map((e: { id: number; status: string }) => [e.id, e.status])).toEqual([
      [second, "ready"],
      [first, "expired"],
    ]);
  });

  it("drops a build that finishes after it was given up on: no file, no mail, the newer export untouched (OSO-807)", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    const late = (await ask(session)).json().data.id;
    await admin`UPDATE data_exports SET requested_at = now() - interval '3 hours' WHERE id = ${late}`;

    // While the late build uploads, the member asks again (failing it as
    // stale) and the new export is built and ready.
    const store = uploadStore();
    const realPut = store.putStream.bind(store);
    let lateKey: string | undefined;
    let fresh = 0;
    const put = vi.spyOn(store, "putStream").mockImplementation(async (...args) => {
      if (lateKey === undefined) {
        lateKey = args[0];
        fresh = (await ask(session)).json().data.id;
        expect(await runDataExportJob({ exportId: fresh })).toEqual({ status: "ready" });
      }
      return realPut(...args);
    });
    const mailsBefore = outbox.to(user.email).length;
    try {
      expect(await runDataExportJob({ exportId: late })).toEqual({ status: "failed" });
    } finally {
      put.mockRestore();
    }

    const freshRow = await exportRow(fresh);
    expect(freshRow.status).toBe("ready");
    expect(await uploadStore().exists(freshRow.storage_key!)).toBe(true);
    expect(await uploadStore().exists(lateKey!)).toBe(false);
    expect(await exportRow(late)).toMatchObject({ status: "failed", storage_key: null });
    // The fresh build's own mail went out inside the upload; the late one sends none.
    expect(outbox.to(user.email)).toHaveLength(mailsBefore + 1);
  });

  it("streams a Bunny original in, and fails the export — not hangs — when one breaks mid-transfer", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    const bunnyVideo = async (guid: string) => {
      const [row] = await admin<{ id: number }[]>`
        INSERT INTO uploads (user_id, sha1, original_filename, url, extension, content_type, filesize, host, external_id)
        VALUES (${user.id}, ${uniq("sha")}, 'klip.mov', ${`bunny://${guid}`}, 'mov', 'video/quicktime', 8, 'bunny', ${guid})
        RETURNING id`;
      return Number(row!.id);
    };
    const video = await bunnyVideo(uniq("guid"));
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async () => new Response("MOVBYTES"));
    try {
      const good = (await ask(session)).json().data.id;
      expect(await runDataExportJob({ exportId: good })).toEqual({ status: "ready" });
      const files = await unzip(
        (await as(app, session, { method: "GET", url: `/api/v1/me/data-exports/${good}/download` })).rawPayload,
      );
      // Compressed unless asked otherwise: the player's MP4, named as one.
      expect(files.get(`filer/${video}-klip.mp4`)!.toString()).toBe("MOVBYTES");
      expect(fetchSpy.mock.calls.map(([url]) => String(url))).not.toContainEqual(expect.stringContaining("/original"));
      expect(json(files, "filer.json")[0]).toMatchObject({ file: video, version: "komprimeret" });

      // The check passes; the download then drops after a few bytes.
      await bunnyVideo(uniq("guid"));
      let calls = 0;
      fetchSpy.mockImplementation(async () =>
        ++calls <= 2
          ? new Response("MOVBYTES")
          : new Response(
              new ReadableStream({
                start(c) {
                  c.enqueue(new TextEncoder().encode("MOV"));
                  c.error(new Error("connection reset"));
                },
              }),
            ),
      );
      const broken = (await ask(session)).json().data.id;
      expect(await runDataExportJob({ exportId: broken })).toEqual({ status: "failed" });
      expect(await exportRow(broken)).toMatchObject({ status: "failed", storage_key: null });
      expect(outbox.ofKind("data_export_ready")).toHaveLength(1);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("leaves out the kinds of file the member chose not to have, and lists them anyway", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    const photo = await storedUpload(user.id, "ferie.jpg", "JPEGBYTES");
    const [pdf] = await admin<{ id: number }[]>`
      INSERT INTO uploads (user_id, sha1, original_filename, url, extension, content_type, filesize)
      VALUES (${user.id}, ${uniq("sha")}, 'referat.pdf', ${urlForKey(originalKey(uniq("sha"), "pdf"))}, 'pdf', 'application/pdf', 5)
      RETURNING id`;
    const [video] = await admin<{ id: number }[]>`
      INSERT INTO uploads (user_id, sha1, original_filename, url, extension, content_type, filesize, host, external_id)
      VALUES (${user.id}, ${uniq("sha")}, 'klip.mov', 'bunny://guid-x', 'mov', 'video/quicktime', 8, 'bunny', 'guid-x')
      RETURNING id`;
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    try {
      const exportId = (await ask(session, uniq("idem-key"), { include: { videos: false, files: false } })).json().data.id;
      expect(await runDataExportJob({ exportId })).toEqual({ status: "ready" });
      // Nothing is fetched for a video that is not going in.
      expect(fetchSpy).not.toHaveBeenCalled();
      const files = await unzip(
        (await as(app, session, { method: "GET", url: `/api/v1/me/data-exports/${exportId}/download` })).rawPayload,
      );
      expect([...files.keys()].filter((name) => name.startsWith("filer/"))).toEqual([`filer/${photo}-ferie.jpg`]);
      const index = new Map(json(files, "filer.json").map((f: { file: number }) => [f.file, f]));
      expect(index.get(Number(pdf!.id))).toMatchObject({ path: null, notIncluded: expect.stringContaining("andre filer") });
      expect(index.get(Number(video!.id))).toMatchObject({ path: null, notIncluded: expect.stringContaining("videoer") });
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("fetches the largest compressed rung there is, and the original when asked for or when there is none", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    const video = async (guid: string, width: number | null, height: number | null) => {
      const [row] = await admin<{ id: number }[]>`
        INSERT INTO uploads (user_id, sha1, original_filename, url, extension, content_type, filesize, host, external_id, width, height)
        VALUES (${user.id}, ${uniq("sha")}, 'klip.mov', ${`bunny://${guid}`}, 'mov', 'video/quicktime', 8, 'bunny', ${guid}, ${width}, ${height})
        RETURNING id`;
      return Number(row!.id);
    };
    // No 1080p rung (the library tops out at 720p), and one video with no rungs at all.
    const hd = await video("guid-hd", 1920, 1080);
    const unknown = await video("guid-unknown", null, null);
    const bare = await video("guid-bare", 1920, 1080);
    const fetched: string[] = [];
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockImplementation(async (url) => {
      const u = String(url);
      fetched.push(u);
      if (u.includes("/guid-bare/play_720p.mp4")) throw new Error("socket reset");
      if (u.includes("/play_1080p.mp4") || u.includes("/guid-bare/play_")) return new Response("", { status: 404 });
      return new Response(u.includes("/original") ? "ORIGINAL" : "MP4-720");
    });
    const zipOf = async (payload?: object) => {
      const exportId = (await ask(session, uniq("idem-key"), payload)).json().data.id;
      expect(await runDataExportJob({ exportId })).toEqual({ status: "ready" });
      return unzip((await as(app, session, { method: "GET", url: `/api/v1/me/data-exports/${exportId}/download` })).rawPayload);
    };
    try {
      const compressed = await zipOf();
      expect(compressed.get(`filer/${hd}-klip.mp4`)!.toString()).toBe("MP4-720");
      // Unknown dimensions start at the top, not at the 360p playback floor.
      expect(compressed.get(`filer/${unknown}-klip.mp4`)!.toString()).toBe("MP4-720");
      expect(fetched).toContainEqual(expect.stringContaining("/guid-unknown/play_1080p.mp4"));
      // A probe that throws moves on down the ladder instead of losing the file.
      expect(compressed.get(`filer/${bare}-klip.mov`)!.toString()).toBe("ORIGINAL");
      expect(json(compressed, "filer.json").find((f: { file: number }) => f.file === bare)).not.toHaveProperty("version");

      fetched.length = 0;
      const asked = await zipOf({ include: { videoOriginals: true } });
      expect(asked.get(`filer/${hd}-klip.mov`)!.toString()).toBe("ORIGINAL");
      expect(fetched.some((url) => url.includes("/play_"))).toBe(false);
    } finally {
      fetchSpy.mockRestore();
    }
  });

  it("classifies a file by its extension when its content type says nothing", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    const [photo] = await admin<{ id: number }[]>`
      INSERT INTO uploads (user_id, sha1, original_filename, url, extension, content_type, filesize)
      VALUES (${user.id}, ${uniq("sha")}, 'foto.jpg', ${urlForKey(originalKey(uniq("sha"), "jpg"))}, 'jpg', 'application/octet-stream', 5)
      RETURNING id`;
    const exportId = (await ask(session, uniq("idem-key"), { include: { images: false } })).json().data.id;
    await runDataExportJob({ exportId });
    const files = await unzip(
      (await as(app, session, { method: "GET", url: `/api/v1/me/data-exports/${exportId}/download` })).rawPayload,
    );
    expect(json(files, "filer.json")[0]).toMatchObject({ file: Number(photo!.id), notIncluded: expect.stringContaining("billeder") });
  });

  it("fails the export when a file vanishes between the check and the zip, before the upload is reading", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    await storedUpload(user.id, "væk.jpg", "BYTES");
    // The check sees it; the read that follows does not.
    const getSpy = vi.spyOn(uploadStore(), "get").mockResolvedValue(null);
    try {
      const exportId = (await ask(session)).json().data.id;
      expect(await runDataExportJob({ exportId })).toEqual({ status: "failed" });
      expect((await exportRow(exportId)).status).toBe("failed");
    } finally {
      getSpy.mockRestore();
    }
  });

  it("hands an export to its owner only", async () => {
    const owner = await createSignedInUser();
    const stranger = await createSignedInUser();
    const exportId = (await ask(await signIn(app, owner.email))).json().data.id;
    await runDataExportJob({ exportId });
    const res = await as(app, await signIn(app, stranger.email), {
      method: "GET",
      url: `/api/v1/me/data-exports/${exportId}/download`,
    });
    expect(res.statusCode).toBe(404);
  });
});

describe("the nightly clean-up", () => {
  it("deletes a file after seven days, and a deleted member's file at once", async () => {
    const keeper = await createSignedInUser();
    const leaver = await createSignedInUser();
    const kept = (await ask(await signIn(app, keeper.email))).json().data.id;
    const orphan = (await ask(await signIn(app, leaver.email))).json().data.id;
    await runDataExportJob({ exportId: kept });
    await runDataExportJob({ exportId: orphan });
    const keptKey = (await exportRow(kept)).storage_key!;
    const orphanKey = (await exportRow(orphan)).storage_key!;
    await admin`DELETE FROM users WHERE id = ${leaver.id}`;

    await runExpireDataExportsJob(new Date());
    expect(await exportRow(orphan)).toMatchObject({ user_id: null, storage_key: null });
    expect(await uploadStore().exists(orphanKey)).toBe(false);
    expect(await exportRow(kept)).toMatchObject({ status: "ready" });
    expect(await uploadStore().exists(keptKey)).toBe(true);

    await runExpireDataExportsJob(new Date(Date.now() + 8 * 86_400_000));
    expect(await exportRow(kept)).toMatchObject({ status: "expired", storage_key: null });
    expect(await uploadStore().exists(keptKey)).toBe(false);
  });

  it("lets a member ask again when a build was lost", async () => {
    const user = await createSignedInUser();
    const session = await signIn(app, user.email);
    const lost = (await ask(session)).json().data.id;
    await runExpireDataExportsJob(new Date(Date.now() + 2 * 86_400_000));
    expect((await exportRow(lost)).status).toBe("failed");
    expect((await ask(session)).statusCode).toBe(201);
  });
});

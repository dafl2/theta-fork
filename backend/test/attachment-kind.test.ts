import { readFile } from "node:fs/promises";
import { join } from "node:path";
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
import { api, signIn } from "./groups-factories.ts";

/**
 * What kind of file is this — the whole way through (OSO-437)
 *
 * THE BUG THESE TESTS EXIST FOR. `post_attachments.kind` is the only thing the
 * renderer branches on: `videoAttachments()` draws `video`, `imageAttachments()`
 * draws `image`, and anything neither list claims is not drawn at all. The
 * write path filled that column with `a.kind ?? "image"` — the request's claim,
 * defaulted — and the composer has never sent a claim: `useAttachments`
 * publishes `[{ uploadId }]` and nothing else. So every video posted through
 * the UI was written as an image row and vanished from its own post. Stage, at
 * the time this was found: 29 `image`, 4 `audio`, **0 `video`** — and the only
 * way anybody had ever seen the player was by PATCHing `kind: "video"` in by
 * hand.
 *
 * WHY IT SURVIVED A FULL TEST SUITE. Every existing attachment test sends
 * `kind: "image"` explicitly and attaches a `.jpg`, so the claim, the default
 * and the truth all agreed and no assertion could tell them apart. These cases
 * are therefore written the way the CLIENT actually writes them — ids only —
 * and they follow one file all the way: composer request -> stored row ->
 * serialized document, which is what `PostCard` reads to decide whether to
 * mount a `<video>`. A unit test over the mapping function would have proved
 * only that the wrong rule was implemented faithfully.
 */

let app: FastifyInstance;
let author: SeededUser;
let group: SeededGroup;
let cookie: string;

/**
 * An upload row as `POST /uploads` leaves one: owned, scoped to the group and
 * `ready`. `extension` and `content_type` are the two columns the classifier
 * reads, so they are the two this takes.
 */
async function upload(input: {
  filename: string;
  extension: string | null;
  contentType: string | null;
}): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, content_type,
                         filesize, user_id, scope_type, scope_id, status)
    VALUES (${uniq("sha")}, ${input.filename}, ${`/uploads/${uniq("f")}`},
            ${input.extension}, ${input.contentType}, 4096,
            ${author.id}, 'group', ${group.id}, 'ready')
    RETURNING id`;
  return Number(rows[0]!.id);
}

interface PostBody {
  data: { id: number; attachments: { uploadId: number; kind: string }[] };
}

/** Exactly what the composer sends: ordered ids, no `kind` (§1.12). */
function compose(uploadIds: number[], text = "Se her") {
  return api(app, {
    method: "POST",
    url: `/api/v1/groups/${group.slug}/posts`,
    cookie,
    payload: {
      bodyMarkdown: text,
      attachments: uploadIds.map((uploadId) => ({ uploadId })),
    },
  });
}

/** The row that was actually written, not the one the response describes. */
async function storedKinds(postId: number): Promise<string[]> {
  const rows = await admin<{ kind: string }[]>`
    SELECT kind FROM post_attachments WHERE post_id = ${postId}
     ORDER BY position`;
  return rows.map((r) => r.kind);
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  author = await createUser({ name: "Videoglad" });
  group = await createGroup({ privacyLevel: "public_group", slug: uniq("gruppe") });
  await createMembership(author.id, group.id);
  cookie = await signIn(author.id);
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("a video posted through the composer", () => {
  it("is stored and served as a video, from ids alone", async () => {
    const id = await upload({
      filename: "klip.mp4",
      extension: "mp4",
      contentType: "video/mp4",
    });

    const res = await compose([id]);
    expect(res.statusCode).toBe(201);

    const post = res.json<PostBody>().data;
    // What `videoAttachments()` filters on, and therefore whether the post
    // renders a player or renders nothing.
    expect(post.attachments).toHaveLength(1);
    expect(post.attachments[0]!.kind).toBe("video");
    expect(await storedKinds(post.id)).toEqual(["video"]);
  });

  /**
   * THE SECOND HALF OF THE SAME BUG. `PostEditor` re-sends the whole list on
   * every save (`attachments: files.uploadIds`), so the old default demoted an
   * existing video to an image the first time its author fixed a typo.
   */
  it("is still a video after the post is edited", async () => {
    const id = await upload({
      filename: "klip.mp4",
      extension: "mp4",
      contentType: "video/mp4",
    });
    const created = await compose([id], "Første udgave");
    const postId = created.json<PostBody>().data.id;

    const edited = await api(app, {
      method: "PATCH",
      url: `/api/v1/posts/${postId}`,
      cookie,
      payload: {
        bodyMarkdown: "Rettet udgave",
        attachments: [{ uploadId: id }],
      },
    });

    expect(edited.statusCode).toBe(200);
    expect(edited.json<PostBody>().data.attachments[0]!.kind).toBe("video");
    expect(await storedKinds(postId)).toEqual(["video"]);
  });

  it("is a video in a comment too", async () => {
    const post = await compose([]);
    const postId = post.json<PostBody>().data.id;
    const id = await upload({
      filename: "svar.mp4",
      extension: "mp4",
      contentType: "video/mp4",
    });

    const comment = await api(app, {
      method: "POST",
      url: `/api/v1/posts/${postId}/comments`,
      cookie,
      payload: { bodyMarkdown: "Her er min", attachments: [{ uploadId: id }] },
    });

    expect(comment.statusCode).toBe(201);
    expect(comment.json<PostBody>().data.attachments[0]!.kind).toBe("video");
  });
});

/**
 * The transcoder rewrites `extension` and `content_type` on success and leaves
 * `original_filename` alone, so a finished `.mov` is an `mp4` row called
 * `klip.mov`. Both states are video — which is the point: the classification
 * cannot change under a job that has already run, and it is read from the
 * columns that job maintains rather than from the name the member's phone gave
 * the file.
 */
describe("a .mov, before and after the transcode", () => {
  it("is a video while it is still quicktime", async () => {
    const id = await upload({
      filename: "klip.mov",
      extension: "mov",
      contentType: "video/quicktime",
    });
    const res = await compose([id]);
    expect(res.json<PostBody>().data.attachments[0]!.kind).toBe("video");
  });

  it("is a video once it has been re-encoded to mp4", async () => {
    const id = await upload({
      filename: "klip.mov",
      extension: "mp4",
      contentType: "video/mp4",
    });
    const res = await compose([id]);
    expect(res.json<PostBody>().data.attachments[0]!.kind).toBe("video");
  });
});

describe("the other kinds, from the same ids-only request", () => {
  it("keeps an image an image", async () => {
    const id = await upload({
      filename: "foto.jpg",
      extension: "jpg",
      contentType: "image/jpeg",
    });
    const res = await compose([id]);
    expect(res.json<PostBody>().data.attachments[0]!.kind).toBe("image");
  });

  /**
   * The 4 rows on stage that DID work. The web tray has no `audio` kind at
   * all, so this is a kind no client can ask for — it exists only because the
   * server classifies the row.
   */
  it("calls a voice memo audio", async () => {
    const id = await upload({
      filename: "optagelse.m4a",
      extension: "m4a",
      contentType: "audio/mp4",
    });
    const res = await compose([id]);
    expect(res.json<PostBody>().data.attachments[0]!.kind).toBe("audio");
  });

  /** Previously `image`, which put a PDF in the gallery as a broken tile. */
  it("calls a document a file", async () => {
    const id = await upload({
      filename: "referat.pdf",
      extension: "pdf",
      contentType: "application/pdf",
    });
    const res = await compose([id]);
    expect(res.json<PostBody>().data.attachments[0]!.kind).toBe("file");
  });

  it("falls back to the content type when the extension says nothing", async () => {
    const id = await upload({
      filename: "klip",
      extension: null,
      contentType: "video/webm",
    });
    const res = await compose([id]);
    expect(res.json<PostBody>().data.attachments[0]!.kind).toBe("video");
  });

  it("keeps the order the composer listed, kind by kind", async () => {
    const video = await upload({
      filename: "a.mp4",
      extension: "mp4",
      contentType: "video/mp4",
    });
    const image = await upload({
      filename: "b.jpg",
      extension: "jpg",
      contentType: "image/jpeg",
    });
    const doc = await upload({
      filename: "c.pdf",
      extension: "pdf",
      contentType: "application/pdf",
    });

    const res = await compose([image, video, doc]);
    const post = res.json<PostBody>().data;
    expect(post.attachments.map((a) => a.kind)).toEqual(["image", "video", "file"]);
    expect(await storedKinds(post.id)).toEqual(["image", "video", "file"]);
  });
});

/**
 * THE POSTS THAT WERE ALREADY BROKEN. Fixing the write path does nothing for a
 * video posted last week: its row still says `image` and nobody edits a post
 * to restore a file they cannot see. `drizzle/0029` is that repair, and this
 * runs the migration's own statements over a row in the state the bug left —
 * so what is checked is the SQL that will run against production, not a
 * paraphrase of it. Re-running it is safe by construction: it is an UPDATE
 * whose predicate excludes what it has already fixed.
 */
describe("the backfill for rows written before the fix", () => {
  it("turns an already-posted video back into a video", async () => {
    const video = await upload({
      filename: "gammel.mp4",
      extension: "mp4",
      contentType: "video/mp4",
    });
    const photo = await upload({
      filename: "gammelt.jpg",
      extension: "jpg",
      contentType: "image/jpeg",
    });
    const created = await compose([video, photo], "Fra dengang");
    const postId = created.json<PostBody>().data.id;

    // Exactly what the old write path wrote: everything filed as an image.
    await admin`
      UPDATE post_attachments SET kind = 'image' WHERE post_id = ${postId}`;

    const sql = await readFile(
      join(import.meta.dirname, "../drizzle/0029_attachment_kind_video_backfill.sql"),
      "utf8",
    );
    for (const statement of sql.split("--> statement-breakpoint")) {
      await admin.unsafe(statement);
    }

    // The video is a video again; the photo, which was never wrong, is left
    // exactly as it was.
    expect(await storedKinds(postId)).toEqual(["video", "image"]);
  });
});

/**
 * `kind` IS STILL ACCEPTED ON THE WIRE — a client that sends it is not
 * answered `400 unknownParameter` — and it is not read. The upload's own
 * record is what a file is; a request field that could silently delete content
 * from a post by disagreeing with it is not a field worth honouring.
 */
describe("a client that claims a kind", () => {
  it("does not turn a video into an image by saying so", async () => {
    const id = await upload({
      filename: "klip.mp4",
      extension: "mp4",
      contentType: "video/mp4",
    });
    const res = await api(app, {
      method: "POST",
      url: `/api/v1/groups/${group.slug}/posts`,
      cookie,
      payload: {
        bodyMarkdown: "Med video",
        attachments: [{ uploadId: id, kind: "image" }],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json<PostBody>().data.attachments[0]!.kind).toBe("video");
  });

  it("does not turn a photo into a video by saying so", async () => {
    const id = await upload({
      filename: "foto.jpg",
      extension: "jpg",
      contentType: "image/jpeg",
    });
    const res = await api(app, {
      method: "POST",
      url: `/api/v1/groups/${group.slug}/posts`,
      cookie,
      payload: {
        bodyMarkdown: "Med billede",
        attachments: [{ uploadId: id, kind: "video" }],
      },
    });
    expect(res.statusCode).toBe(201);
    expect(res.json<PostBody>().data.attachments[0]!.kind).toBe("image");
  });
});

import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { relocateEmojiUrl } from "../src/modules/media/relocate.ts";
import { mediaUrl } from "../src/modules/media/url.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createPost,
  createUser,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { insertSealedMessages } from "./dm-crypto-helpers.ts";

/**
 * THE EMOJI THAT REACTED WITH NOTHING — drizzle/0034, OSO-479
 *
 * `reactions.custom_emoji_url` and its two siblings hold a snapshot of the
 * emoji's image. A row written before the cutover holds the raw OBJECT-STORE
 * PATH instead of the `/theta/media/<id>` encoding, and `relocateEmojiUrl`
 * publishes NULL for one of those on purpose — putting a layout-disclosing,
 * unsigned, tier-blind URL on the v1 wire is cutover blocker F-1. So the
 * reaction renders with no image at all.
 *
 * NO CODE PATH CAN COVER THE REPAIR, because the repair is one UPDATE per
 * table that runs once on deploy. What is exercised here is therefore the
 * MIGRATION'S OWN STATEMENTS, read off disk and run against rows seeded in the
 * two shapes production and stage actually hold — the same technique
 * `test/attachment-kind.test.ts` uses for drizzle/0029, and for the same
 * reason: a paraphrase of the SQL would prove only that the paraphrase works.
 *
 * The assertion that matters is the LAST one in each case: not that the column
 * changed, but that `relocateEmojiUrl` — the function the serializers call —
 * answers a URL where it used to answer NULL. That is the defect, stated in
 * the terms a reader of the reaction sees it in.
 *
 * PRODUCTION IS NOT REACHABLE FROM CI OR FROM A DEVELOPMENT HOST, so the
 * counts this was written against (2 / 4 / 4 on 2026-08-27) cannot be asserted
 * anywhere. What can be asserted is that the statements do the right thing to
 * each of the three shapes a row can be in, which is what these cases are.
 */

/** A sha1 is 40 lowercase hex, and the path layout is what carries it. */
function sha(seed: string): string {
  return seed.repeat(40).slice(0, 40);
}

/** What stage stored: the canonical `uploads.url`, prefixed. */
function stagePath(sha1: string): string {
  return `/uploads/default/original/1X/${sha1}.png`;
}

/** What production stored: an absolute SeaweedFS URL (quirk M2). */
function prodPath(sha1: string): string {
  return `//theta-seaweedfs-filer:8333/theta/original/1X/${sha1}.png`;
}

let author: SeededUser;
let group: SeededGroup;
let posts: number[];
let messages: number[];

async function upload(sha1: string): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, content_type,
                         filesize, user_id)
    VALUES (${sha1}, 'emoji.png', ${stagePath(sha1)}, 'png', 'image/png', 512,
            ${author.id})
    RETURNING id`;
  return Number(rows[0]!.id);
}

/** Run the migration exactly as the migrator will. Safe to call twice. */
async function runBackfill(): Promise<void> {
  const file = join(import.meta.dirname, "../drizzle/0034_emoji_url_names_a_row.sql");
  for (const statement of (await readFile(file, "utf8")).split("--> statement-breakpoint")) {
    await admin.unsafe(statement);
  }
}

/**
 * Seed one row per stored shape into all three tables, and read the three
 * columns back the same way. The tables are unrelated, so the alternative was
 * three near-identical cases; the shapes are what differ, not the tables.
 */
async function seedAll(values: string[]): Promise<void> {
  for (const [i, value] of values.entries()) {
    await admin`
      INSERT INTO reactions (post_id, user_id, emoji, custom_emoji_url)
      VALUES (${posts[i]!}, ${author.id}, ${`:emoji${i}:`}, ${value})`;
    await admin`
      INSERT INTO message_reactions (message_id, user_id, emoji, custom_emoji_url)
      VALUES (${messages[0]!}, ${author.id}, ${`:emoji${i}:`}, ${value})`;
    await admin`
      INSERT INTO user_emoji_frequencies (user_id, emoji, custom_emoji_url, count)
      VALUES (${author.id}, ${`:emoji${i}:`}, ${value}, 1)`;
  }
}

/** The three columns, ordered the way they were seeded. */
async function storedUrls(): Promise<{
  reactions: (string | null)[];
  messageReactions: (string | null)[];
  frequencies: (string | null)[];
}> {
  const read = async (table: string, order: string): Promise<(string | null)[]> => {
    const rows = await admin.unsafe<{ url: string | null }[]>(
      `SELECT custom_emoji_url AS url FROM ${table} ORDER BY ${order}`,
    );
    return rows.map((r) => r.url);
  };
  return {
    reactions: await read("reactions", "emoji"),
    messageReactions: await read("message_reactions", "emoji"),
    frequencies: await read("user_emoji_frequencies", "emoji"),
  };
}

async function clearReactions(): Promise<void> {
  await admin`DELETE FROM reactions`;
  await admin`DELETE FROM message_reactions`;
  await admin`DELETE FROM user_emoji_frequencies`;
}

beforeAll(async () => {
  author = await createUser({ name: "Reaktionsglad" });
  group = await createGroup({ slug: "backfill-gruppe" });

  posts = [];
  for (const body of ["En", "To", "Tre"]) {
    posts.push(await createPost({ groupId: group.id, authorId: author.id, bodyRaw: body }));
  }

  const conversation = await admin<{ id: number }[]>`
    INSERT INTO conversations (created_by_id) VALUES (${author.id}) RETURNING id`;
  messages = await insertSealedMessages(Number(conversation[0]!.id), [
    { seq: 1, authorId: author.id, bodyRaw: "Hej", bodyHtml: "<p>Hej</p>" },
  ]);
});

afterAll(async () => {
  await closeFactories();
});

describe("drizzle/0034 — the pre-cutover emoji snapshots", () => {
  it("rewrites both storage shapes and leaves an unknown sha1 alone", async () => {
    await clearReactions();

    const staged = await upload(sha("a"));
    const produced = await upload(sha("b"));
    // Seeded with NO upload row: the file it named is not in this database.
    const orphan = sha("c");

    // `:emoji0:`, `:emoji1:`, `:emoji2:` — the order `storedUrls` reads in.
    await seedAll([stagePath(sha("a")), prodPath(sha("b")), stagePath(orphan)]);

    // Before: every one of them is a storage path, and every one of them is
    // published as NULL. This is the reaction with no image.
    for (const value of [stagePath(sha("a")), prodPath(sha("b")), stagePath(orphan)]) {
      expect(relocateEmojiUrl(value, new Set())).toBeNull();
    }

    await runBackfill();

    const expected = [mediaUrl(staged), mediaUrl(produced), stagePath(orphan)];
    const after = await storedUrls();
    expect(after.reactions).toEqual(expected);
    expect(after.messageReactions).toEqual(expected);
    expect(after.frequencies).toEqual(expected);

    // The value is byte-identical to what a reaction made today writes: the
    // default variant, no suffix.
    expect(after.reactions[0]).toBe(`/theta/media/${staged}`);

    // And that is the point of the whole migration — the two rewritten rows
    // now reach the wire as media URLs instead of as nothing.
    expect(relocateEmojiUrl(after.reactions[0]!, new Set([staged]))).toBe(
      `/api/v1/media/${staged}/emoji`,
    );
    expect(relocateEmojiUrl(after.reactions[1]!, new Set([produced]))).toBe(
      `/api/v1/media/${produced}/emoji`,
    );

    // The third is exactly the string it was. It still renders as no image,
    // which is no worse than before — and it is the only record left of what
    // that reaction pointed at, so it is not blanked and not an error.
    expect(relocateEmojiUrl(after.reactions[2]!, new Set())).toBeNull();
  });

  /**
   * `uploads_sha1_idx` is a lookup index, not a unique one: two members
   * uploading the same file are two rows with two owners. Both name the same
   * bytes, so either would serve the same image — but the choice still has to
   * be one a second run makes again, or a re-deploy would churn the column.
   */
  it("picks the lowest upload id when one sha1 has several rows", async () => {
    await clearReactions();

    const first = await upload(sha("d"));
    const second = await upload(sha("d"));
    // Ids are random since OSO-883, so "lowest" is not "first inserted".
    const lowest = Math.min(first, second);

    await seedAll([stagePath(sha("d"))]);
    await runBackfill();

    expect((await storedUrls()).reactions).toEqual([mediaUrl(lowest)]);
  });

  /**
   * The migrator runs a file once, but a deploy that fails between statements
   * and is re-run does not, and neither does a hand re-run against a database
   * somebody is repairing. The predicate excludes what it has already fixed.
   */
  it("is idempotent, and leaves a row that was already canonical alone", async () => {
    await clearReactions();

    const staged = await upload(sha("e"));
    const untouched = await upload(sha("f"));
    await seedAll([stagePath(sha("e")), mediaUrl(untouched)]);

    await runBackfill();
    const once = await storedUrls();
    await runBackfill();
    const twice = await storedUrls();

    expect(once.reactions).toEqual([mediaUrl(staged), mediaUrl(untouched)]);
    expect(twice).toEqual(once);
  });

  /**
   * The columns also hold values that name no upload row at all — an absolute
   * CDN URL, `/images/emoji/...` for a standard emoji recorded as custom.
   * `relocateEmojiUrl` passes those through untouched because they still
   * resolve, so the backfill must not touch them either.
   */
  it("does not touch a value that is not a storage path", async () => {
    await clearReactions();
    await seedAll(["https://cdn.example.com/glad.png", "/images/emoji/smile.png"]);

    await runBackfill();

    expect((await storedUrls()).reactions).toEqual([
      "https://cdn.example.com/glad.png",
      "/images/emoji/smile.png",
    ]);
  });
});

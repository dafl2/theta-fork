import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { renderBody } from "../src/lib/markdown.ts";
import { repairGluedMentions } from "../tools/body-blocks/glued-mentions.ts";
import { admin, closeFactories, createGroup, createPost, createUser } from "./factories.ts";

/**
 * OSO-703: a body saved before OSO-680 with `@[id]` glued to the word before
 * it (`Hej@[292]`) renders the raw token. The repair inserts the space and
 * re-renders the body; it notifies nobody.
 */

let group: { id: number };
let author: { id: number };
let lotte: { id: number };

beforeAll(async () => {
  group = await createGroup({ privacyLevel: "public_group" });
  author = await createUser({ name: "Serge" });
  lotte = await createUser({ name: "Lotte" });
});

afterAll(closeFactories);

/** A post as the write path stored it then: rendered, the glued token dead. */
async function seed(raw: string): Promise<number> {
  const { bodyHtml } = renderBody(raw, { mentions: [{ id: lotte.id, name: "Lotte" }] });
  return createPost({ groupId: group.id, authorId: author.id, bodyRaw: raw, bodyHtml });
}

const read = async (id: number) =>
  (
    await admin<{ raw: string; html: string; blocks: unknown }[]>`
      SELECT body_raw AS raw, body_html AS html, body_blocks AS blocks FROM posts WHERE id = ${id}`
  )[0]!;

describe("repairGluedMentions", () => {
  it("unglues the token, links the mention and writes no notification", async () => {
    const glued = await seed(`Hej@[${lotte.id}] og **tak**`);
    const fine = await seed(`Hej @[${lotte.id}]`);
    // The parser's guard is ASCII: this one already links.
    const danish = await seed(`Tak på@[${lotte.id}]`);
    const fineBefore = await read(fine);

    const dry = await repairGluedMentions(admin, { dryRun: true });
    expect(dry.repaired).toContain(glued);
    expect(dry.repaired).not.toContain(danish);
    expect((await read(glued)).raw).toBe(`Hej@[${lotte.id}] og **tak**`);

    await repairGluedMentions(admin);

    const row = await read(glued);
    const expected = renderBody(`Hej @[${lotte.id}] og **tak**`, {
      mentions: [{ id: lotte.id, name: "Lotte" }],
    });
    expect(row.raw).toBe(`Hej @[${lotte.id}] og **tak**`);
    expect(row.html).toBe(expected.bodyHtml);
    expect(row.html).toContain(`data-user-id="${lotte.id}"`);
    expect(row.blocks).toEqual(expected.bodyBlocks);
    expect(await read(fine)).toEqual(fineBefore);

    const mentions = await admin`SELECT 1 FROM post_mentions WHERE post_id = ${glued} AND user_id = ${lotte.id}`;
    expect(mentions).toHaveLength(1);
    const notifications = await admin`SELECT 1 FROM notifications WHERE user_id = ${lotte.id}`;
    expect(notifications).toHaveLength(0);

    // Idempotent.
    expect((await repairGluedMentions(admin)).repaired).toEqual([]);
  });

  it("leaves a body this renderer did not write, and names it", async () => {
    const legacy = await createPost({
      groupId: group.id,
      authorId: author.id,
      bodyRaw: `Hej@[${lotte.id}]`,
      bodyHtml: "<p>noget helt andet</p>",
    });
    const result = await repairGluedMentions(admin);
    expect(result.notReproduced).toContain(legacy);
    expect((await read(legacy)).raw).toBe(`Hej@[${lotte.id}]`);
  });
});

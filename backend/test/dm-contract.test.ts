import { afterAll, describe, expect, it } from "vitest";
import { admin, closeFactories, createGroup, createUser, uniq } from "./factories.ts";

/**
 * RELEASE B (DM spec §4, drizzle/0096): the database itself refuses DM text
 * that is not sealed. `''` stays allowed — it is what delete and scrub write.
 */
afterAll(closeFactories);

async function conversation(): Promise<{ id: number; userId: number; groupId: number }> {
  const user = await createUser({ name: "Kontrakt" });
  const group = await createGroup({ privacyLevel: "public_group", slug: uniq("contract") });
  const [row] = await admin<{ id: string }[]>`
    INSERT INTO conversations (created_by_id) VALUES (${user.id}) RETURNING id`;
  return { id: Number(row!.id), userId: user.id, groupId: group.id };
}

describe("the Release B CHECKs", () => {
  it("refuse a plaintext conversation name", async () => {
    const c = await conversation();
    await expect(admin`UPDATE conversations SET name = 'Klartekst' WHERE id = ${c.id}`).rejects.toThrow(
      /conversations_name_shape/,
    );
  });

  it("refuse plaintext message text, and allow the scrub's ''", async () => {
    const c = await conversation();
    await expect(admin`
      INSERT INTO messages (conversation_id, seq, author_id, body_raw, body_html, published_at)
      VALUES (${c.id}, 1, ${c.userId}, 'klartekst', '<p>klartekst</p>', now())`).rejects.toThrow(/messages_text_sealed/);
    await expect(admin`
      INSERT INTO messages (conversation_id, seq, author_id, body_raw, body_html, body_blocks, published_at, deleted_at)
      VALUES (${c.id}, 2, ${c.userId}, '', '', '[]'::jsonb, now(), now())`).resolves.toBeDefined();
  });

  it("refuse a plaintext DM excerpt, and leave other notifications alone", async () => {
    const c = await conversation();
    await expect(admin`
      INSERT INTO notifications (user_id, notification_type, data)
      VALUES (${c.userId}, 1016, ${admin.json({ conversation_id: c.id, excerpt: "klartekst" })})`).rejects.toThrow(
      /notifications_dm_excerpt_sealed/,
    );
    await expect(admin`
      INSERT INTO notifications (user_id, notification_type, data)
      VALUES (${c.userId}, 1001, ${admin.json({ excerpt: "et opslag" })})`).resolves.toBeDefined();
  });

  it("refuse a plaintext report snapshot line", async () => {
    const c = await conversation();
    const reporter = await createUser({ name: "Anmelder" });
    await expect(admin`
      INSERT INTO dm_reports (conversation_id, reported_user_id, reported_by_id, group_id, messages_snapshot)
      VALUES (${c.id}, ${c.userId}, ${reporter.id}, ${c.groupId},
              ${admin.json([{ created_at: "2026-01-01T00:00:00Z", text: "klartekst" }])})`).rejects.toThrow(
      /dm_reports_snapshot_sealed/,
    );
  });

  it("refuse a plaintext DM transcript", async () => {
    const c = await conversation();
    await expect(admin`
      INSERT INTO group_bot_traces (group_id, bot_user_id, kind, succeeded, transcript)
      VALUES (${c.groupId}, ${c.userId}, 'dm', true, ${admin.json([{ role: "user", content: "klartekst" }])})`).rejects.toThrow(
      /group_bot_traces_dm_transcript_sealed/,
    );
  });
});

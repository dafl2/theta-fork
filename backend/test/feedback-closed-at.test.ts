import { afterAll, describe, expect, it } from "vitest";
import { discoveryRepo, notificationsRepo } from "../src/data/index.ts";
import { admin, closeFactories, createUser } from "./factories.ts";

afterAll(closeFactories);

async function feedback(userId: number): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO feedbacks (user_id, message) VALUES (${userId}, 'hej') RETURNING id`;
  return Number(rows[0]!.id);
}
const closedAt = async (id: number) =>
  (await admin<{ closed_at: Date | null }[]>`SELECT closed_at FROM feedbacks WHERE id = ${id}`)[0]!
    .closed_at;

describe("setFeedbackStatus", () => {
  it("stamps closed_at on close, keeps the first stamp, and clears it on reopen", async () => {
    const user = await createUser();
    const id = await feedback(user.id);
    const set = (s: "open" | "solved" | "ignored") =>
      notificationsRepo.withSystemData((ctx) => discoveryRepo.setFeedbackStatus(ctx, id, s));

    expect(await closedAt(id)).toBeNull();
    await set("solved");
    const first = await closedAt(id);
    expect(first).toBeInstanceOf(Date);
    await set("ignored");
    expect(await closedAt(id)).toEqual(first);
    await set("open");
    expect(await closedAt(id)).toBeNull();
  });
});

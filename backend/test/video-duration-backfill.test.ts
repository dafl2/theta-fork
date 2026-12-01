import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { BunnyVideo } from "../src/modules/uploads/bunny.ts";
import { backfillVideoDurations } from "../src/db/video-duration-backfill.ts";
import { admin, closeFactories, createUser, uniq } from "./factories.ts";

/**
 * OSO-1158: Bunny videos that were ready before `uploads.duration_seconds`
 * existed get their length from Bunny's API, once, and nothing else is touched.
 */

let owner: { id: number };

beforeAll(async () => {
  owner = await createUser({ name: "Klipper" });
});

afterAll(closeFactories);

async function seed(input: {
  guid: string;
  status?: string;
  host?: string;
  duration?: number | null;
}): Promise<number> {
  const host = input.host ?? "bunny";
  const rows = await admin<{ id: string }[]>`
    INSERT INTO uploads
      (user_id, sha1, original_filename, url, extension, content_type, filesize,
       scope_type, status, host, external_id, duration_seconds)
    VALUES
      (${owner.id}, ${uniq("sha")}, 'v.mov', ${`bunny://${input.guid}`}, 'mov',
       'video/mp4', 1024, 'legacy', ${input.status ?? "ready"}, ${host},
       ${host === "bunny" ? input.guid : null}, ${input.duration ?? null})
    RETURNING id`;
  return Number(rows[0]!.id);
}

const durationOf = async (id: number) =>
  (
    await admin<{ d: number | null }[]>`
      SELECT duration_seconds AS d FROM uploads WHERE id = ${id}`
  )[0]!.d;

/** Bunny's answers by guid; a missing guid is a 404, "boom" a network error. */
function stub(lengths: Record<string, number | null | "boom">) {
  const asked: string[] = [];
  return {
    asked,
    async getVideo(guid: string): Promise<BunnyVideo | null> {
      asked.push(guid);
      if (!(guid in lengths)) return null;
      const length = lengths[guid];
      if (length === "boom") throw new Error("bunny down");
      return { guid, status: 3, width: 1080, height: 1920, length: length ?? null };
    },
  };
}

describe("backfillVideoDurations", () => {
  it("fills ready Bunny videos, leaves everything else, and is idempotent", async () => {
    const [a, b, gone, unknown, flaky] = [1, 2, 3, 4, 5].map(() => uniq("guid"));
    const ready = await seed({ guid: a! });
    const known = await seed({ guid: b!, duration: 7 });
    const processing = await seed({ guid: uniq("guid"), status: "processing" });
    const local = await seed({ guid: uniq("guid"), host: "local" });
    const missing = await seed({ guid: gone! });
    const noLength = await seed({ guid: unknown! });
    const errored = await seed({ guid: flaky! });
    const api = stub({ [a!]: 83, [b!]: 99, [unknown!]: null, [flaky!]: "boom" });

    const dry = await backfillVideoDurations(admin, api, { dryRun: true });
    expect(dry.filled).toContain(ready);
    expect(await durationOf(ready)).toBeNull();

    const run = await backfillVideoDurations(admin, api);
    expect(run.filled).toContain(ready);
    expect(run.gone).toContain(missing);
    expect(run.unknown).toContain(noLength);
    expect(run.errored).toContain(errored);
    expect(await durationOf(ready)).toBe(83);
    // A length already written is never asked about, let alone overwritten.
    expect(await durationOf(known)).toBe(7);
    expect(api.asked).not.toContain(b);
    for (const id of [processing, local, missing, noLength, errored]) {
      expect(await durationOf(id)).toBeNull();
    }

    const again = await backfillVideoDurations(admin, api);
    expect(again.filled).not.toContain(ready);
  });
});

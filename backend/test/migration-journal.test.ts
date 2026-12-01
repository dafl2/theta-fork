import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

/**
 * Drizzle's migrator applies a journal entry only if its `when` is LATER than
 * the newest migration the database has already applied. So an entry stamped
 * in the future (0062 once was) silently swallows every migration merged after
 * it with an earlier stamp — no error, the schema simply stops moving.
 */
describe("drizzle/meta/_journal.json", () => {
  const { entries } = JSON.parse(
    readFileSync(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"),
  ) as { entries: { tag: string; when: number }[] };

  it("stamps every entry later than the one before it", () => {
    for (let i = 1; i < entries.length; i++) {
      expect(entries[i]!.when, entries[i]!.tag).toBeGreaterThan(entries[i - 1]!.when);
    }
  });

  it("stamps no entry in the future", () => {
    for (const entry of entries) expect(entry.when, entry.tag).toBeLessThanOrEqual(Date.now());
  });
});

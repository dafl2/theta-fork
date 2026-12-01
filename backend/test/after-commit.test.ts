import { describe, expect, it } from "vitest";
import { afterCommit, withAfterCommit } from "../src/db/after-commit.ts";

/**
 * The opener is faked: `withAfterCommit` only needs `db.transaction`'s shape,
 * and "resolved" is what COMMIT means to it. The real openers are covered
 * through `notify()` in notification-jobs.test.ts.
 */
const open = <T>(body: (tx: object) => Promise<T>) => body({});

describe("afterCommit", () => {
  it("runs the hooks after the transaction body, in order", async () => {
    const log: string[] = [];
    await withAfterCommit(open, async (tx) => {
      afterCommit(tx, async () => void log.push("first"));
      afterCommit(tx, async () => void log.push("second"));
      log.push("body");
    });
    expect(log).toEqual(["body", "first", "second"]);
  });

  it("runs nothing when the transaction throws", async () => {
    const log: string[] = [];
    await expect(
      withAfterCommit(open, async (tx) => {
        afterCommit(tx, async () => void log.push("hook"));
        throw new Error("rolled back");
      }),
    ).rejects.toThrow("rolled back");
    expect(log).toEqual([]);
  });

  it("swallows a failing hook and still runs the next one", async () => {
    const log: string[] = [];
    const result = await withAfterCommit(open, async (tx) => {
      afterCommit(tx, async () => {
        throw new Error("enqueue failed");
      });
      afterCommit(tx, async () => void log.push("next"));
      return "committed";
    });
    expect(result).toBe("committed");
    expect(log).toEqual(["next"]);
  });

  it("refuses a transaction once it has settled", async () => {
    let kept: object | undefined;
    await withAfterCommit(open, async (tx) => {
      kept = tx;
    });
    expect(afterCommit(kept!, async () => {})).toBe(false);
  });

  it("refuses a transaction it did not open", () => {
    expect(afterCommit({}, async () => {})).toBe(false);
  });
});

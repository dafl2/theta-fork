import { describe, expect, it } from "vitest";
import { holdUntilFloor, REFUSAL_FLOOR_MS, verifyAgainstDummy } from "../src/auth/password.ts";
import { PasswordWork, passwordWork, passwordWorkLimits } from "../src/auth/password-work.ts";
import { Problem } from "../src/http/problems.ts";

/**
 * OSO-1616 #17 — the bound on password hashing and verification
 * (src/auth/password-work.ts). No KDF runs here: the work is a promise the
 * test settles by hand, so what is pinned is the limiter and nothing else.
 */

/** A piece of work the test finishes when it chooses. */
function job() {
  let finish!: (value: string) => void;
  let fail!: (error: Error) => void;
  const done = new Promise<string>((resolve, reject) => {
    finish = resolve;
    fail = reject;
  });
  return { work: () => done, finish, fail };
}

const tick = () => new Promise((resolve) => setImmediate(resolve));

describe("PasswordWork", () => {
  it("never runs more than its limit at once, and starts the waiting ones in order", async () => {
    const limiter = new PasswordWork(2, 10);
    const started: number[] = [];
    let running = 0;
    let peak = 0;
    const jobs = Array.from({ length: 6 }, () => job());
    const results = jobs.map((j, i) =>
      limiter.run(async () => {
        started.push(i);
        peak = Math.max(peak, ++running);
        try {
          return await j.work();
        } finally {
          running--;
        }
      }),
    );
    await tick();
    expect(started).toEqual([0, 1]);

    // Finished out of order: the queue is still first come, first served.
    jobs[1]!.finish("b");
    await tick();
    expect(started).toEqual([0, 1, 2]);
    jobs[0]!.finish("a");
    jobs[2]!.finish("c");
    await tick();
    expect(started).toEqual([0, 1, 2, 3, 4]);
    for (const j of jobs.slice(3)) j.finish("x");
    expect(await Promise.all(results)).toEqual(["a", "b", "c", "x", "x", "x"]);
    expect(started).toEqual([0, 1, 2, 3, 4, 5]);
    expect(peak).toBe(2);
  });

  it("refuses what the queue has no room for, with 429 and Retry-After, and runs none of it", async () => {
    const limiter = new PasswordWork(1, 2);
    const held = job();
    const first = limiter.run(held.work);
    const waiting = [limiter.run(async () => "w1"), limiter.run(async () => "w2")];

    let ran = false;
    const refused = await limiter
      .run(async () => {
        ran = true;
      })
      .catch((error: unknown) => error);
    expect(refused).toBeInstanceOf(Problem);
    expect((refused as Problem).code).toBe("rateLimited");
    expect((refused as Problem).retryAfter).toBeGreaterThan(0);
    expect(ran).toBe(false);
    // The door says the same before anything is looked up.
    expect(() => limiter.admit()).toThrow(Problem);

    held.finish("first");
    expect(await first).toBe("first");
    expect(await Promise.all(waiting)).toEqual(["w1", "w2"]);
    // Room again.
    expect(() => limiter.admit()).not.toThrow();
    expect(await limiter.run(async () => "after")).toBe("after");
  });

  it("gives the slot back when the work rejects or throws", async () => {
    const limiter = new PasswordWork(1, 0);
    await expect(limiter.run(() => Promise.reject(new Error("rejected")))).rejects.toThrow("rejected");
    await expect(
      limiter.run(() => {
        throw new Error("thrown");
      }),
    ).rejects.toThrow("thrown");
    // With one slot and no queue, a leaked slot would refuse this.
    expect(await limiter.run(async () => "free")).toBe("free");

    // And a waiting one is started by a failure as by a success.
    const roomy = new PasswordWork(1, 1);
    const failing = job();
    const first = roomy.run(failing.work);
    const second = roomy.run(async () => "second");
    failing.fail(new Error("boom"));
    await expect(first).rejects.toThrow("boom");
    expect(await second).toBe("second");
  });

  it("tells the ticket how long its work waited, and only that", async () => {
    const limiter = new PasswordWork(1, 2);
    const held = job();
    const first = limiter.run(held.work);
    const ticket = limiter.admit();
    const second = limiter.run(async () => "second", ticket);
    await new Promise((resolve) => setTimeout(resolve, 30));
    held.finish("first");
    await first;
    await second;
    expect(Number(ticket.waitedNs) / 1e6).toBeGreaterThanOrEqual(25);
    ticket.release();

    const unqueued = limiter.admit();
    await limiter.run(async () => "x", unqueued);
    expect(unqueued.waitedNs).toBe(0n);
    unqueued.release();
    expect(limiter.occupied).toBe(0);
  });
});

/**
 * Review round 1: `admit()` RESERVES a place. A request that was let in is
 * never refused later, and the place is given back however the request ends.
 */
describe("a reserved place", () => {
  it("counts against the room from the moment it is given, and is given back by release", () => {
    const limiter = new PasswordWork(1, 1);
    const a = limiter.admit();
    const b = limiter.admit();
    expect(limiter.occupied).toBe(2);
    // Full on reservations alone: nothing has run yet.
    expect(() => limiter.admit()).toThrow(Problem);

    // Admitted, then the request ended without doing any work.
    a.release();
    expect(limiter.occupied).toBe(1);
    // Twice is once.
    a.release();
    expect(limiter.occupied).toBe(1);
    expect(() => limiter.admit().release()).not.toThrow();
    b.release();
    expect(limiter.occupied).toBe(0);
  });

  it("is never refused at run, even with every other place taken by work without a ticket", async () => {
    const limiter = new PasswordWork(1, 1);
    const ticket = limiter.admit();
    const held = job();
    const first = limiter.run(held.work);
    // One running, one reserved: no room for work that did not reserve.
    await expect(limiter.run(async () => "late")).rejects.toBeInstanceOf(Problem);

    const mine = limiter.run(async () => "mine", ticket);
    held.finish("first");
    expect(await first).toBe("first");
    expect(await mine).toBe("mine");

    // The place is the request's until it ends: a second piece of work (the
    // new password's hash after the old one's check) is not refused either.
    const again = job();
    const other = limiter.run(again.work);
    const second = limiter.run(async () => "second", ticket);
    again.finish("other");
    await other;
    expect(await second).toBe("second");

    ticket.release();
    expect(limiter.occupied).toBe(0);
  });

  it("is given back when the work throws and the request then ends", async () => {
    const limiter = new PasswordWork(1, 0);
    const ticket = limiter.admit();
    await expect(limiter.run(() => Promise.reject(new Error("boom")), ticket)).rejects.toThrow("boom");
    // Still the request's, until it ends.
    expect(limiter.occupied).toBe(1);
    ticket.release();
    expect(limiter.occupied).toBe(0);
    expect(await limiter.run(async () => "free")).toBe("free");
  });

  it("released while its work is still running, the place goes when the work ends", async () => {
    const limiter = new PasswordWork(1, 0);
    const ticket = limiter.admit();
    const held = job();
    const running = limiter.run(held.work, ticket);
    // The client went away mid-hash.
    ticket.release();
    expect(limiter.occupied).toBe(1);
    held.finish("done");
    await running;
    expect(limiter.occupied).toBe(0);
    // A released ticket is no reservation: it takes its chances like any other.
    const blocker = job();
    const other = limiter.run(blocker.work);
    await expect(limiter.run(async () => "x", ticket)).rejects.toBeInstanceOf(Problem);
    blocker.finish("b");
    await other;
    expect(limiter.occupied).toBe(0);
  });

  it("a burst: every refusal is at the door, none after the lookup", async () => {
    const limiter = new PasswordWork(2, 16);
    const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
    const outcome = { refusedAtDoor: 0, refusedAtWork: 0, done: 0 };
    await Promise.all(
      Array.from({ length: 60 }, async () => {
        let ticket;
        try {
          ticket = limiter.admit();
        } catch {
          outcome.refusedAtDoor++;
          return;
        }
        try {
          await sleep(5); // the account lookup
          await limiter.run(() => sleep(10), ticket);
          outcome.done++;
        } catch {
          outcome.refusedAtWork++;
        } finally {
          ticket.release();
        }
      }),
    );
    expect(outcome).toEqual({ refusedAtDoor: 42, refusedAtWork: 0, done: 18 });
    expect(limiter.occupied).toBe(0);
  });
});

describe("the process's limiter", () => {
  it("leaves libuv's pool threads free for everything else that uses it", () => {
    expect(passwordWorkLimits({ cores: 8, poolSize: 4 })).toEqual({ concurrency: 2, queue: 16 });
    expect(passwordWorkLimits({ cores: 1, poolSize: 4 })).toEqual({ concurrency: 1, queue: 8 });
    expect(passwordWorkLimits({ cores: 16, poolSize: 16 })).toEqual({ concurrency: 14, queue: 112 });
    // Never zero, whatever it is given.
    expect(passwordWorkLimits({ cores: 4, poolSize: 1 }).concurrency).toBe(1);
    expect(passwordWork.concurrency).toBeGreaterThanOrEqual(1);
  });
});

describe("the refusal floor and the queue", () => {
  const msSince = (t: bigint) => Number(process.hrtime.bigint() - t) / 1e6;

  it("does not count time spent queued towards a refusal's age", async () => {
    // A request that arrived 200 ms ago and stood in the queue for all of it:
    // its KDF has only just run, so the whole floor is still owed.
    const arrived = process.hrtime.bigint() - 200_000_000n;
    const before = process.hrtime.bigint();
    await holdUntilFloor(arrived, { waitedNs: 200_000_000n, release() {} });
    expect(msSince(before)).toBeGreaterThanOrEqual(REFUSAL_FLOOR_MS - 10);

    // The same age with no wait is past the floor already.
    const again = process.hrtime.bigint();
    await holdUntilFloor(arrived);
    expect(msSince(again)).toBeLessThan(50);
  });
});

describe("the dummy hash, when the boot did not make it", () => {
  it("is made on the request's own place, so an unknown address is not refused where a known one is not", async () => {
    // This file started no server, so no dummy hash exists yet. One request
    // holds a place; everything else is taken by other work.
    const ticket = passwordWork.admit();
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    const others = Array.from({ length: passwordWork.concurrency + passwordWork.queue - 1 }, () =>
      passwordWork.run(() => held),
    );
    expect(passwordWork.occupied).toBe(passwordWork.concurrency + passwordWork.queue);

    const verdict = verifyAgainstDummy("et-forkert-kodeord", ticket);
    const early = await Promise.race([verdict.catch((error: unknown) => error), tick().then(() => "waiting")]);
    expect(early).toBe("waiting");

    release();
    await Promise.all(others);
    expect(await verdict).toBe(false);
    ticket.release();
    expect(passwordWork.occupied).toBe(0);
  });
});

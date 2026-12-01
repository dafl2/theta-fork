import { availableParallelism } from "node:os";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { Problem } from "../http/problems.ts";

/**
 * A BOUND ON PASSWORD WORK (OSO-1616) — how many argon2id and PBKDF2
 * computations this process runs at once, and how many may wait.
 *
 * WHY THERE HAS TO BE ONE. Both KDFs are expensive on purpose, and every
 * sign-in attempt buys one whether or not the address exists (the dummy
 * verification in ./password.ts). The per-address and per-origin counters in
 * ./rate-limit.ts stop one caller; they do not stop many callers arriving at
 * once. Unbounded, that work does not fail, it piles up where nothing can see
 * it:
 *
 *   - `argon2` (a Napi::AsyncWorker) and `crypto.pbkdf2` both run on LIBUV'S
 *     THREADPOOL, four threads unless `UV_THREADPOOL_SIZE` says otherwise.
 *     The same four serve `fs`, `dns.lookup`, `zlib` and the rest of async
 *     `crypto`. Four logins in flight and a file read or a hostname lookup
 *     waits behind them; forty, and it waits for all forty.
 *   - one argon2id at the library defaults holds 64 MiB while it runs.
 *
 * THE NUMBERS.
 *   concurrency = min(cores, pool size - 2), at least 1. Two pool threads are
 *     always left for everything else. With the default pool that is 2 at
 *     once, and at most 128 MiB.
 *   queue = 8 per slot (16 by default): the last one in waits about eight
 *     verifications.
 *
 * WHAT THAT DOES AND DOES NOT BOUND. It bounds POOL THREADS and memory, not
 * CPU: this `argon2` build is threaded, and one hash at p=4 starts up to four
 * threads of its own outside the pool, so two at once can ask for eight
 * cores' worth. And the throughput is NOT MEASURED ON PRODUCTION: ./password.ts
 * records 47-57 ms a verification on an idle host, and on this host under
 * load one took 144 ms, which is about 10 a second per process, not 30, and
 * a last-in wait above a second. The process logs what it was sized from
 * once at boot (src/index.ts).
 *
 * PER PROCESS. Production runs two replicas, each with its own limiter, so the
 * site as a whole runs twice the concurrency and holds twice the queue, and
 * one replica can refuse while the other has room.
 *
 * FULL IS REFUSED, NOT QUEUED: `429` with `Retry-After`, the answer the auth
 * rate limiter already gives and both clients already show. A route calls
 * `admitPasswordWork()` BEFORE it charges the attempt or looks any account
 * up, so the refusal is the same for an address that exists and one that
 * does not, and it costs nobody a sign-in attempt. That call RESERVES the
 * request's place (see `PasswordWorkTicket`). Work with no ticket (the tools,
 * a first password at activation) is bounded by `run()` itself.
 */

/** Seconds. A full queue drains in under one. */
const RETRY_AFTER_SECONDS = 2;
const QUEUE_PER_SLOT = 8;
/** Pool threads kept for fs, dns, zlib and the rest of crypto. */
const POOL_THREADS_LEFT_FREE = 2;
/** libuv's default when `UV_THREADPOOL_SIZE` is unset. */
const DEFAULT_POOL_SIZE = 4;

export function passwordWorkLimits(host: { cores: number; poolSize: number }): {
  concurrency: number;
  queue: number;
} {
  const concurrency = Math.max(1, Math.min(host.cores, host.poolSize - POOL_THREADS_LEFT_FREE));
  return { concurrency, queue: concurrency * QUEUE_PER_SLOT };
}

/**
 * A REQUEST'S PLACE IN THE LIMITER, from `admit()` until the request ends.
 *
 * It is a RESERVATION: it counts against the room from the moment it is
 * given, so a request that was let in is never refused later, however many
 * arrived with it. Without that a burst got through the door together and was
 * refused at the work instead, after the attempt had been charged to the
 * address and the account looked up. The place stays the request's across
 * every piece of work it does (the check of the old password, then the hash of
 * the new one), and `release()` gives it back, once, whenever it is called.
 *
 * `waitedNs` is how long the request's work stood in the queue. The sign-in
 * floor (`holdUntilFloor`) adds it, so a refusal's age is "the wait, then the
 * floor" on every path. Without it a wait longer than the floor would let the
 * KDFs' different costs show again.
 */
export interface PasswordWorkTicket {
  waitedNs: bigint;
  release(): void;
}

/** Where a ticket's place is: held idle, in use by its work, or given back. */
type Place = "reserved" | "working" | "released";

export class PasswordWork {
  readonly concurrency: number;
  readonly queue: number;
  #running = 0;
  /** First in, first out: each entry starts one waiting piece of work. */
  #waiting: (() => void)[] = [];
  /** Places held by tickets whose request is doing something else right now. */
  #reserved = 0;
  #places = new WeakMap<PasswordWorkTicket, Place>();

  constructor(concurrency: number, queue: number) {
    this.concurrency = concurrency;
    this.queue = queue;
  }

  /**
   * Every place in use: running, waiting, and reserved. Never above
   * `concurrency + queue`. Reserved ones count although they run nothing, so
   * work WITHOUT a ticket (activation's hash, the dummy hash at boot) can be
   * refused while a hash slot sits idle, by requests still looking their
   * account up or sitting out the sign-in floor. Intended: their place is
   * what lets them not be refused later.
   */
  get occupied(): number {
    return this.#running + this.#waiting.length + this.#reserved;
  }

  #full(): boolean {
    return this.occupied >= this.concurrency + this.queue;
  }

  /** Reserve a place, or refuse now, before the caller has looked anything up. */
  admit(): PasswordWorkTicket {
    if (this.#full()) throw overloaded();
    this.#reserved++;
    const ticket: PasswordWorkTicket = {
      waitedNs: 0n,
      release: () => {
        // Mid-work, the place goes when the work ends (`run`'s finally).
        if (this.#places.get(ticket) === "reserved") this.#reserved--;
        this.#places.set(ticket, "released");
      },
    };
    this.#places.set(ticket, "reserved");
    return ticket;
  }

  async run<T>(work: () => Promise<T>, ticket?: PasswordWorkTicket): Promise<T> {
    // A reserved place cannot be refused: it is already counted. Anything
    // else (no ticket, a released one, one whose work is already running)
    // takes a place of its own if there is one.
    const held = ticket !== undefined && this.#places.get(ticket) === "reserved";
    if (held) {
      this.#reserved--;
      this.#places.set(ticket, "working");
    } else if (this.#full()) {
      throw overloaded();
    }

    if (this.#running < this.concurrency) {
      this.#running++;
    } else {
      const queuedAt = process.hrtime.bigint();
      // Resolved by the piece of work that finishes: its slot is handed over,
      // so `#running` does not move.
      await new Promise<void>((start) => this.#waiting.push(start));
      if (ticket) ticket.waitedNs += process.hrtime.bigint() - queuedAt;
    }
    try {
      return await work();
    } finally {
      const next = this.#waiting.shift();
      if (next) next();
      else this.#running--;
      // Back to a held place, unless the request ended while this ran.
      if (held && this.#places.get(ticket) === "working") {
        this.#reserved++;
        this.#places.set(ticket, "reserved");
      }
    }
  }
}

function overloaded(): Problem {
  return new Problem("rateLimited", { retryAfter: RETRY_AFTER_SECONDS });
}

const host = {
  cores: availableParallelism(),
  poolSize: Number(process.env.UV_THREADPOOL_SIZE) || DEFAULT_POOL_SIZE,
};
const limits = passwordWorkLimits(host);

/** The one limiter every hash and verification in this process goes through. */
export const passwordWork = new PasswordWork(limits.concurrency, limits.queue);

/** What the process was sized from and to, for the boot log. */
export const passwordWorkSizing = { ...limits, ...host };

const tickets = new WeakMap<FastifyRequest, PasswordWorkTicket>();

/**
 * A ROUTE'S DOOR: reserve this request's place, or refuse it with the `429`.
 * Called before the attempt is charged and before any account is looked up.
 *
 * THE PLACE IS GIVEN BACK BY `installPasswordWork`, NOT BY THE ROUTE, so no
 * handler can forget to. Once per request: asking again answers the place it
 * already has.
 */
export function admitPasswordWork(request: FastifyRequest): PasswordWorkTicket {
  const mine = tickets.get(request);
  if (mine) return mine;
  const ticket = passwordWork.admit();
  tickets.set(request, ticket);
  return ticket;
}

/**
 * RELEASED WHEN THE RAW RESPONSE CLOSES, which is the one event every ending
 * has: after 'finish' for an answer that went out, and by itself when the
 * client's socket goes first (test/password-work-socket.test.ts).
 *
 * NOT Fastify's `onResponse` and `onRequestAbort`, which between them miss
 * the ordinary hang-up. These are POSTs whose body is read before the handler
 * runs; Node marks a request aborted only while its message is incomplete, so
 * `onRequestAbort` never fires once the handler has started, and a write to
 * a destroyed socket emits no 'finish', so `onResponse` does not either. Every
 * such hang-up kept its place for good.
 *
 * A handler still running when its client left: a place that was idle is
 * free at once, and work it starts afterwards takes a place of its own if
 * there is one; a place whose work is waiting or running goes when that work
 * ends (`PasswordWork.run`).
 */
export function installPasswordWork(app: FastifyInstance): void {
  app.addHook("onRequest", async (request, reply) => {
    reply.raw.once("close", () => tickets.get(request)?.release());
  });
}

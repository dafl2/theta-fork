import { connect, type AddressInfo, type Socket } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import * as passwords from "../src/auth/password.ts";
import { passwordWork, type PasswordWorkTicket } from "../src/auth/password-work.ts";
import { usersRepo } from "../src/data/index.ts";
import { buildServer } from "../src/server.ts";
import { closeFactories, uniq } from "./factories.ts";

/**
 * OSO-1616 #17 — A CLIENT THAT HANGS UP MUST NOT KEEP ITS PLACE.
 *
 * Over a real socket, because `inject()` cannot show it: these are POSTs, the
 * body has been read before the handler runs, and a socket destroyed after
 * that fires neither Fastify's `onRequestAbort` (Node only marks a request
 * aborted while its message is incomplete) nor `onResponse` (a write to a
 * destroyed socket emits no 'finish'). A place released by those two hooks
 * was kept for good, and eighteen such hang-ups closed password sign-in on
 * the process until it was restarted.
 *
 * No KDF runs: the dummy verification is replaced by work the test settles,
 * run through the real limiter with the request's own ticket.
 */

let app: FastifyInstance;
let port: number;

/** Send one whole sign-in for an unknown address and leave the socket open. */
function signInOverSocket(): Promise<Socket> {
  const body = JSON.stringify({ login: `${uniq("ghost")}@example.test`, password: "hemmeligt-og-langt-123" });
  return new Promise((resolve, reject) => {
    const socket = connect(port, "127.0.0.1", () => {
      socket.write(
        "POST /api/v1/sessions HTTP/1.1\r\n" +
          "Host: 127.0.0.1\r\n" +
          "Content-Type: application/json\r\n" +
          "X-Theta-Client: theta-test/1.0\r\n" +
          `Content-Length: ${Buffer.byteLength(body)}\r\n\r\n${body}`,
        () => resolve(socket),
      );
    });
    socket.on("error", reject);
  });
}

function gate() {
  let open!: () => void;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { opened, open };
}

const occupied = (n: number) => vi.waitFor(() => expect(passwordWork.occupied).toBe(n), { timeout: 3000 });

/** With room again, a sign-in is let in: 401 for the unknown address, not the limiter's 429. */
async function expectAdmitted(): Promise<void> {
  const res = await app.inject({
    method: "POST",
    url: "/api/v1/sessions",
    headers: { "x-theta-client": "theta-test/1.0", "content-type": "application/json" },
    payload: { login: `${uniq("ghost")}@example.test`, password: "hemmeligt-og-langt-123" },
  });
  expect(res.statusCode, res.body).toBe(401);
}

beforeAll(async () => {
  app = await buildServer();
  await app.listen({ port: 0, host: "127.0.0.1" });
  port = (app.server.address() as AddressInfo).port;
});

afterAll(async () => {
  await app?.close();
  await closeFactories();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe("a client that hangs up gives its place back", () => {
  it("(a) while the handler is still looking the account up, before any work", async () => {
    const lookup = gate();
    const looking = vi.spyOn(usersRepo, "findLoginCandidate").mockImplementation(async () => {
      await lookup.opened;
      return null;
    });
    vi.spyOn(passwords, "verifyAgainstDummy").mockResolvedValue(false);

    const socket = await signInOverSocket();
    await vi.waitFor(() => expect(looking).toHaveBeenCalled());
    expect(passwordWork.occupied).toBe(1);

    socket.destroy();
    await occupied(0);
    // The handler finishes into the closed connection, and nothing comes back.
    lookup.open();
    await occupied(0);
    vi.restoreAllMocks();
    vi.spyOn(passwords, "verifyAgainstDummy").mockResolvedValue(false);
    await expectAdmitted();
    await occupied(0);
  });

  it("(b) while its work is queued behind running work", async () => {
    // Every slot busy with somebody else's work, so this request's waits.
    const others = gate();
    const running = Array.from({ length: passwordWork.concurrency }, () => passwordWork.run(() => others.opened));
    let queued = false;
    vi.spyOn(passwords, "verifyAgainstDummy").mockImplementation(async (_plaintext, ticket?: PasswordWorkTicket) => {
      queued = true;
      await passwordWork.run(async () => {}, ticket);
      return false;
    });

    const socket = await signInOverSocket();
    await vi.waitFor(() => expect(queued).toBe(true));
    expect(passwordWork.occupied).toBe(passwordWork.concurrency + 1);

    socket.destroy();
    // Still in the queue: the place goes when the work has had its turn.
    others.open();
    await Promise.all(running);
    await occupied(0);
    await expectAdmitted();
    await occupied(0);
  });

  it("(c) while its work is running", async () => {
    const work = gate();
    let started = false;
    vi.spyOn(passwords, "verifyAgainstDummy").mockImplementation(async (_plaintext, ticket?: PasswordWorkTicket) => {
      await passwordWork.run(async () => {
        started = true;
        await work.opened;
      }, ticket);
      return false;
    });

    const socket = await signInOverSocket();
    await vi.waitFor(() => expect(started).toBe(true));
    expect(passwordWork.occupied).toBe(1);

    socket.destroy();
    // Mid-work the place is still in use…
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(passwordWork.occupied).toBe(1);
    // …and goes when the work ends, not back to a reservation nobody holds.
    work.open();
    await occupied(0);
    vi.restoreAllMocks();
    vi.spyOn(passwords, "verifyAgainstDummy").mockResolvedValue(false);
    await expectAdmitted();
    await occupied(0);
  });

  it("a whole limiter's worth of hang-ups leaves it empty", async () => {
    vi.spyOn(passwords, "verifyAgainstDummy").mockImplementation(async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      return false;
    });
    const places = passwordWork.concurrency + passwordWork.queue;
    const sockets = await Promise.all(Array.from({ length: places }, () => signInOverSocket()));
    for (const socket of sockets) socket.destroy();
    await occupied(0);
    await expectAdmitted();
  });
});

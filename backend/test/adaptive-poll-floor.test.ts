import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { resetConfig } from "../src/config.ts";
import {
  AdaptivePollFloor,
  DOWN_DWELL_MS,
  jitterPollAfterMs,
  pollFloorController,
  pollFloorMs,
  STEPS,
} from "../src/http/adaptive-poll-floor.ts";
import { registry } from "../src/lib/metrics.ts";
import { buildServer } from "../src/server.ts";
import { closeFactories, createGroup, createMembership, createUser } from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * THE ADAPTIVE POLL FLOOR (THETA_POLL_FLOOR_ADAPTIVE). What it must get right:
 *   1. it steps up as the event loop fills, one step at a time, to 10 s at most;
 *   2. it comes down only once the load has stayed well below the step under
 *      it for a full dwell, one step per dwell, so it cannot oscillate;
 *   3. off, nothing changes (the fixed floor alone, no jitter); on, the fixed
 *      floor still holds as the lower bound;
 *   4. on the wire, a poll advertises the floor with ±10 % jitter.
 */

const feed = (c: AdaptivePollFloor, u: number, fromMs: number, samples: number, stepMs = 2_000) => {
  for (let i = 0; i < samples; i++) c.observe(u, fromMs + i * stepMs);
  return fromMs + samples * stepMs;
};

describe("the controller", () => {
  it("starts at 1 s and stays there while the loop has room", () => {
    const c = new AdaptivePollFloor();
    feed(c, 0.3, 0, 50);
    expect(c.floorMs()).toBe(1_000);
  });

  it("climbs one step at a time under full load, to 10 s and no further", () => {
    const c = new AdaptivePollFloor();
    const floors: number[] = [];
    for (let i = 0; i < 20; i++) {
      c.observe(1, i * 2_000);
      floors.push(c.floorMs());
    }
    const steps = STEPS.map((s) => s.floorMs);
    // Never skips a step: each change moves to the next floor up.
    for (let i = 1; i < floors.length; i++) {
      if (floors[i] !== floors[i - 1]) {
        expect(steps.indexOf(floors[i]!)).toBe(steps.indexOf(floors[i - 1]!) + 1);
      }
    }
    expect(floors.at(-1)).toBe(10_000);
    expect(c.level).toBe(STEPS.length - 1);
  });

  it("holds a step while the load sits just under it (hysteresis)", () => {
    const c = new AdaptivePollFloor();
    let t = feed(c, 0.7, 0, 20); // smoothed ~0.7: past 0.5 and 0.65, not 0.75
    expect(c.floorMs()).toBe(3_000);
    // 0.6 is under the 0.65 step but not 0.1 under it: it stays.
    t = feed(c, 0.6, t, 100);
    expect(c.floorMs()).toBe(3_000);
  });

  it("comes down one step per dwell once the load has stayed low", () => {
    const c = new AdaptivePollFloor();
    let t = feed(c, 1, 0, 10);
    expect(c.floorMs()).toBe(10_000);
    // Quiet: the smoothed value falls below every step within seconds, but
    // the floor lets go one step per DOWN_DWELL_MS.
    t = feed(c, 0, t, 5);
    expect(c.floorMs()).toBe(10_000);
    t = feed(c, 0, t, DOWN_DWELL_MS / 2_000 + 1);
    expect(c.floorMs()).toBe(5_000);
    t = feed(c, 0, t, (DOWN_DWELL_MS / 2_000) * 3 + 3);
    expect(c.floorMs()).toBe(1_000);
  });

  it("restarts the dwell when the load comes back before it is over", () => {
    const c = new AdaptivePollFloor();
    let t = feed(c, 0.8, 0, 20); // settles at the 5 s step (past 0.75, under 0.85)
    expect(c.floorMs()).toBe(5_000);
    t = feed(c, 0, t, 10); // quiet: a dwell starts
    t = feed(c, 1, t, 2); // load back above the step under it: the dwell is void
    t = feed(c, 0, t, 10); // not a full dwell since
    expect(c.floorMs()).toBe(5_000);
    t = feed(c, 0, t, DOWN_DWELL_MS / 2_000 + 1);
    expect(c.floorMs()).toBe(3_000);
  });
});

describe("the switch", () => {
  afterEach(() => {
    delete process.env.THETA_POLL_FLOOR_ADAPTIVE;
    delete process.env.THETA_POLL_AFTER_FLOOR_MS;
    resetConfig();
    pollFloorController().level = 0;
  });

  it("off: the fixed floor alone and no jitter", () => {
    process.env.THETA_POLL_AFTER_FLOOR_MS = "3000";
    resetConfig();
    pollFloorController().level = STEPS.length - 1;
    expect(pollFloorMs()).toBe(3_000);
    expect(jitterPollAfterMs(1_000, () => 0)).toBe(1_000);
  });

  it("on: the adaptive step, never under the fixed floor, with ±10 % jitter", () => {
    process.env.THETA_POLL_FLOOR_ADAPTIVE = "1";
    process.env.THETA_POLL_AFTER_FLOOR_MS = "2500";
    resetConfig();
    pollFloorController().level = 0;
    expect(pollFloorMs()).toBe(2_500);
    pollFloorController().level = 3;
    expect(pollFloorMs()).toBe(5_000);
    expect(jitterPollAfterMs(5_000, () => 0)).toBe(4_500);
    expect(jitterPollAfterMs(5_000, () => 0.999999)).toBe(5_500);
  });

  it("exports the floor as theta_poll_floor_ms", async () => {
    process.env.THETA_POLL_FLOOR_ADAPTIVE = "1";
    resetConfig();
    pollFloorController().level = 2;
    expect(await registry.metrics()).toContain("theta_poll_floor_ms 3000");
  });
});

describe("on the wire", () => {
  let app: FastifyInstance;
  let cookie = "";
  let groupId = 0;

  beforeAll(async () => {
    process.env.THETA_POLL_FLOOR_ADAPTIVE = "1";
    resetConfig();
    app = await buildServer();
    const me = await createUser();
    const g = await createGroup({ privacyLevel: "public_group" });
    groupId = g.id;
    await createMembership(me.id, g.id, { status: "active" });
    cookie = await signIn(me.id);
  });

  afterAll(async () => {
    delete process.env.THETA_POLL_FLOOR_ADAPTIVE;
    resetConfig();
    pollFloorController().level = 0;
    await app.close();
    await closeFactories();
  });

  it("a group feed poll advertises the pod's floor, jittered", async () => {
    pollFloorController().level = 3; // 5 s
    const res = await app.inject({
      method: "GET",
      url: `/api/v1/groups/${groupId}/posts`,
      headers: { cookie, "x-theta-client": "test/1" },
    });
    expect(res.statusCode).toBe(200);
    const pollAfterMs = (res.json() as { meta: { pollAfterMs: number } }).meta.pollAfterMs;
    expect(pollAfterMs).toBeGreaterThanOrEqual(4_500);
    expect(pollAfterMs).toBeLessThanOrEqual(5_500);
  });
});

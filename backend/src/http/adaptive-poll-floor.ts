import { performance, type EventLoopUtilization } from "node:perf_hooks";
import { Gauge } from "@prometheus-io/client";
import { config } from "../config.ts";
import { registry } from "../lib/metrics.ts";

/**
 * THE ADAPTIVE POLL FLOOR (THETA_POLL_FLOOR_ADAPTIVE=1).
 *
 * Every pollable read advertises `meta.pollAfterMs`, and the clients wait
 * exactly that long; the floor (`finishEnvelope`) raises it. A fixed floor is
 * a trade made in advance: 3 s all day costs freshness when the site is quiet
 * and is still too little when a crowd arrives. This one follows the load of
 * the pod that answers: 1 s while the pod has room, slower in steps as its
 * event loop fills.
 *
 * WHY THE EVENT LOOP: since prepared statements (theta#71) the backend, not
 * the database, is what saturates first (launch load test 2026-12-02: ~7 cores
 * across 10 pods at 2,000 users, p95 rising, the database with room), and a
 * Node pod's capacity is one event loop. `eventLoopUtilization()` is the share
 * of time that loop is busy: local, cheap, no coordination between pods, and
 * it moves within seconds. Each pod decides for the clients it answers; a
 * client's next poll may land on another pod and get that pod's answer.
 *
 * WHY STEPS, HYSTERESIS AND A SLOW WAY DOWN: the floor changes the load it is
 * measured from. Raised on a busy pod, the clients poll less, the loop calms,
 * and a floor that followed it straight back down would oscillate. So it moves
 * one step at a time, up as soon as the smoothed utilization crosses a step,
 * down only once it has stayed well below the step under it (`HYSTERESIS`)
 * for `DOWN_DWELL_MS`.
 *
 * JITTER (±10 %) on every advertised cadence while this is on, so a thousand
 * clients that started together do not keep polling in the same second.
 *
 * Off: the fixed THETA_POLL_AFTER_FLOOR_MS alone, exactly as before. On: that
 * fixed value still holds as the lower bound.
 */

/** Floor per step, and the smoothed utilization at which it steps up. */
export const STEPS: readonly { floorMs: number; upAt: number }[] = [
  { floorMs: 1_000, upAt: 0.5 },
  { floorMs: 2_000, upAt: 0.65 },
  { floorMs: 3_000, upAt: 0.75 },
  { floorMs: 5_000, upAt: 0.85 },
  { floorMs: 10_000, upAt: Number.POSITIVE_INFINITY },
];
/** How far below the step under it the utilization must be to step down. */
export const HYSTERESIS = 0.1;
/** How long it must stay there first. */
export const DOWN_DWELL_MS = 30_000;
/** Smoothing: fast up, slow down. */
const ALPHA_UP = 0.5;
const ALPHA_DOWN = 0.15;
/** How often the sampler reads the loop. */
export const SAMPLE_MS = 2_000;

export class AdaptivePollFloor {
  level = 0;
  smoothed = 0;
  private lowSince: number | null = null;

  /** One utilization sample (0..1) at `nowMs`. */
  observe(utilization: number, nowMs: number): void {
    const u = Math.min(1, Math.max(0, utilization));
    const alpha = u > this.smoothed ? ALPHA_UP : ALPHA_DOWN;
    this.smoothed += alpha * (u - this.smoothed);

    if (this.smoothed > STEPS[this.level]!.upAt) {
      this.level = Math.min(STEPS.length - 1, this.level + 1);
      this.lowSince = null;
      return;
    }
    if (this.level > 0 && this.smoothed < STEPS[this.level - 1]!.upAt - HYSTERESIS) {
      this.lowSince ??= nowMs;
      if (nowMs - this.lowSince >= DOWN_DWELL_MS) {
        this.level -= 1;
        // The next step down waits a full dwell of its own.
        this.lowSince = nowMs;
      }
      return;
    }
    this.lowSince = null;
  }

  floorMs(): number {
    return STEPS[this.level]!.floorMs;
  }
}

const controller = new AdaptivePollFloor();
let timer: NodeJS.Timeout | null = null;

export function adaptiveFloorEnabled(): boolean {
  return config().THETA_POLL_FLOOR_ADAPTIVE;
}

/**
 * The floor `defineRoute` hands `finishEnvelope`: the fixed one, raised to
 * this pod's adaptive step when that is on.
 */
export function pollFloorMs(): number {
  const fixed = config().THETA_POLL_AFTER_FLOOR_MS;
  return adaptiveFloorEnabled() ? Math.max(fixed, controller.floorMs()) : fixed;
}

/** ±10 % on an advertised cadence while the adaptive floor is on; else unchanged. */
export function jitterPollAfterMs(ms: number, random: () => number = Math.random): number {
  if (!adaptiveFloorEnabled()) return ms;
  return Math.max(1, Math.round(ms * (0.9 + 0.2 * random())));
}

/**
 * Starts the sampler in the web process (src/index.ts). A no-op when the
 * adaptive floor is off. The timer is unref'd: it never holds the process.
 */
export function startAdaptivePollFloor(): void {
  if (!adaptiveFloorEnabled() || timer) return;
  let last: EventLoopUtilization = performance.eventLoopUtilization();
  timer = setInterval(() => {
    const now = performance.eventLoopUtilization();
    controller.observe(performance.eventLoopUtilization(now, last).utilization, Date.now());
    last = now;
  }, SAMPLE_MS);
  timer.unref();
}

/** Tests: the controller the sampler feeds. */
export function pollFloorController(): AdaptivePollFloor {
  return controller;
}

new Gauge({
  name: "theta_poll_floor_ms",
  help: "The poll floor this pod advertises (meta.pollAfterMs lower bound), fixed or adaptive.",
  registers: [registry],
  collect() {
    this.set(pollFloorMs());
  },
});

new Gauge({
  name: "theta_event_loop_utilization",
  help: "Smoothed event-loop utilization (0..1) the adaptive poll floor steps on; 0 while it is off.",
  registers: [registry],
  collect() {
    this.set(adaptiveFloorEnabled() ? controller.smoothed : 0);
  },
});

/**
 * DM CRYPTO COUNTERS FOR PROMETHEUS (DM spec §5 "Operations"): unwraps, cache
 * hits and misses, OpenBao errors, open failures, and whether OpenBao answered
 * the last call. Plain numbers in process memory, rendered in the text
 * exposition format and served by src/lib/metrics-server.ts — no client
 * library for six series. A restart resets the counters, which `increase()`
 * in the alert rules (theta-kube-setup monitoring/alerts.yaml) handles.
 */
export const dmMetrics = {
  unwraps: 0,
  cacheHits: 0,
  cacheMisses: 0,
  openbaoErrors: 0,
  openFailures: 0,
  /** 1 after an OpenBao round trip that succeeded, 0 after one that failed; null before the first. */
  openbaoUp: null as 0 | 1 | null,
};

type Counter = "unwraps" | "cacheHits" | "cacheMisses" | "openbaoErrors" | "openFailures";

const COUNTERS: readonly (readonly [string, string, Counter])[] = [
  ["theta_dm_unwraps_total", "Conversation data keys unwrapped by the key provider.", "unwraps"],
  ["theta_dm_key_cache_hits_total", "Conversation key lookups answered from the cache.", "cacheHits"],
  ["theta_dm_key_cache_misses_total", "Conversation key lookups that needed an unwrap.", "cacheMisses"],
  ["theta_dm_openbao_errors_total", "OpenBao calls that failed or were refused.", "openbaoErrors"],
  ["theta_dm_open_failures_total", "DM fields that would not open (tamper, AAD mismatch, missing key).", "openFailures"],
];

export function renderDmMetrics(): string {
  let out = "";
  for (const [name, help, field] of COUNTERS) {
    out += `# HELP ${name} ${help}\n# TYPE ${name} counter\n${name} ${dmMetrics[field]}\n`;
  }
  if (dmMetrics.openbaoUp !== null) {
    out +=
      "# HELP theta_dm_openbao_up Whether the last OpenBao call from this process succeeded.\n" +
      `# TYPE theta_dm_openbao_up gauge\ntheta_dm_openbao_up ${dmMetrics.openbaoUp}\n`;
  }
  return out;
}

/** Tests only. */
export function resetDmMetrics(): void {
  for (const [, , field] of COUNTERS) dmMetrics[field] = 0;
  dmMetrics.openbaoUp = null;
}

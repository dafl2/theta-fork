import type { DataContext } from "../../data/context.ts";
import * as dmKeysRepo from "../../data/dm-keys.ts";
import { DmKeysUnavailableError } from "./errors.ts";
import { keyProvider } from "./kek.ts";
import { dmMetrics } from "./metrics.ts";

/**
 * CONVERSATION KEYS, CACHED (DM spec §1, E5).
 *
 * A page of DMs needs the keys of every conversation on it. They are read
 * wrapped from the database (one query) and unwrapped in ONE batch call for
 * whatever the cache does not hold. The cache is per process: TTL 5 minutes,
 * at most 10 000 keys, oldest out first. With it, OpenBao's audit log holds
 * at most one unwrap per conversation per pod per 5 minutes.
 *
 * KEYED BY THE WRAPPED VALUE, not the conversation id: a rewrapped key is a
 * clean miss, a shredded conversation a clean absence, and a reused id (a
 * test's RESTART IDENTITY) can never be handed a stale key.
 *
 * CALLERS GET COPIES. Eviction zero-fills the cached buffer (best effort —
 * the GC may have copied it); a caller mid-seal holding that same buffer
 * would seal with zeros. So every key handed out is `Buffer.from(cached)`,
 * and the cache never holds a buffer anybody else was given.
 *
 * ONE UNWRAP PER KEY IN FLIGHT. Concurrent misses on the same wrapped key (a
 * busy group chat after a pod start, or after the TTL) share the unwrap that
 * is already under way instead of each asking OpenBao: `pending` holds it
 * until it settles, and a batch asks only for the keys nobody else is
 * already asking for.
 */
export const KEY_CACHE_TTL_MS = 5 * 60_000;
export const KEY_CACHE_CAP = 10_000;

interface Entry {
  key: Buffer;
  expires: number;
}

const cache = new Map<string, Entry>();
/** Wrapped → the batch unwrapping it. The batch's map holds private copies, zero-filled once every waiter has copied. */
const pending = new Map<string, Promise<Map<string, Buffer>>>();
let clock: () => number = Date.now;
/** Bumped by `forgetDmKeys`: a batch or a new key started before a forget must not repopulate the cache after it. */
let generation = 0;

function drop(wrapped: string, entry: Entry): void {
  entry.key.fill(0);
  cache.delete(wrapped);
}

function lookup(wrapped: string, now: number): Buffer | null {
  const entry = cache.get(wrapped);
  if (!entry) return null;
  if (entry.expires <= now) {
    drop(wrapped, entry);
    return null;
  }
  return Buffer.from(entry.key);
}

function remember(wrapped: string, key: Buffer, now: number): void {
  const existing = cache.get(wrapped);
  if (existing) drop(wrapped, existing);
  while (cache.size >= KEY_CACHE_CAP) {
    const oldest = cache.entries().next().value as [string, Entry];
    drop(oldest[0], oldest[1]);
  }
  cache.set(wrapped, { key: Buffer.from(key), expires: now + KEY_CACHE_TTL_MS });
}

function startUnwrap(misses: string[], now: number): Promise<Map<string, Buffer>> {
  const started = generation;
  const batch = (async () => {
    const keys = await keyProvider().unwrap(misses);
    const got = new Map<string, Buffer>();
    misses.forEach((w, i) => {
      const key = keys[i];
      if (!key) return;
      dmMetrics.unwraps += 1;
      if (started === generation) remember(w, key, now);
      got.set(w, Buffer.from(key));
      key.fill(0);
    });
    return got;
  })();
  for (const w of misses) pending.set(w, batch);
  const settle = () => {
    for (const w of misses) if (pending.get(w) === batch) pending.delete(w);
  };
  // Every waiter copies in a `.then` on the batch itself — a microtask — so
  // by the next macrotask they all have their copies.
  batch.then((got) => {
    settle();
    setImmediate(() => {
      for (const key of got.values()) key.fill(0);
    });
  }, settle);
  return batch;
}

/** Wrapped → key: cache hits, plus ONE unwrap call for every miss nobody is already unwrapping. What does not unwrap is absent. */
export async function unwrapKeys(wrapped: readonly string[]): Promise<Map<string, Buffer>> {
  const now = clock();
  const out = new Map<string, Buffer>();
  const misses: string[] = [];
  const waits: Promise<void>[] = [];
  const copyFrom = (keys: readonly string[]) => (got: Map<string, Buffer>) => {
    for (const w of keys) {
      const key = got.get(w);
      if (key) out.set(w, Buffer.from(key));
    }
  };
  for (const w of new Set(wrapped)) {
    const hit = lookup(w, now);
    if (hit) {
      dmMetrics.cacheHits += 1;
      out.set(w, hit);
      continue;
    }
    dmMetrics.cacheMisses += 1;
    const inFlight = pending.get(w);
    if (inFlight) waits.push(inFlight.then(copyFrom([w])));
    else misses.push(w);
  }
  if (misses.length > 0) waits.push(startUnwrap(misses, now).then(copyFrom(misses)));
  await Promise.all(waits);
  return out;
}

/** The keys of the conversations the viewer may see (RLS), for one page. */
export async function conversationKeys(
  ctx: DataContext,
  ids: readonly number[],
): Promise<Map<number, Buffer>> {
  const wrapped = await dmKeysRepo.wrappedConversationKeys(ctx, ids);
  const keys = await unwrapKeys([...wrapped.values()]);
  const out = new Map<number, Buffer>();
  for (const [id, w] of wrapped) {
    const key = keys.get(w);
    if (key) out.set(id, key);
  }
  return out;
}

/** The key behind each report the viewer may moderate (`app_dm_report_keys`). */
export async function reportKeys(
  ctx: DataContext,
  reportIds: readonly number[],
): Promise<Map<number, { conversationId: number; key: Buffer }>> {
  const wrapped = await dmKeysRepo.wrappedReportKeys(ctx, reportIds);
  const keys = await unwrapKeys([...wrapped.values()].map((r) => r.wrapped));
  const out = new Map<number, { conversationId: number; key: Buffer }>();
  for (const [reportId, r] of wrapped) {
    const key = keys.get(r.wrapped);
    // Several reports from one conversation share its key; each gets a copy.
    if (key) out.set(reportId, { conversationId: r.conversationId, key: Buffer.from(key) });
  }
  return out;
}

/** A fresh key for a NEW conversation, already cached under its wrapped form. */
export async function newConversationKey(): Promise<{ key: Buffer; wrapped: string }> {
  const started = generation;
  const { key, wrapped } = await keyProvider().newDataKey();
  if (started === generation) remember(wrapped, key, clock());
  return { key, wrapped };
}

/**
 * THE KEY A WRITE SEALS UNDER — creating one for a conversation from before
 * encryption on its first write.
 *
 * A stored key that does not unwrap is REFUSED, not replaced: writing under a
 * new key would leave everything already sealed unreadable.
 *
 * TWO FIRST WRITERS (two pods, or a send racing the backfill) both see NULL
 * and both mint a key; `setConversationKeyIfMissing` lets exactly one store
 * it — the other's UPDATE waits on the row lock and then matches nothing —
 * and the loser re-reads the winner's key in a new statement and seals under
 * THAT. Its own key was never stored and never used, so it is forgotten.
 * Callers fetch the key BEFORE they lock the conversation row themselves, so
 * no OpenBao round trip happens while that lock is held.
 */
export async function ensureConversationKey(ctx: DataContext, id: number): Promise<Buffer> {
  const stored = (await dmKeysRepo.wrappedConversationKeys(ctx, [id])).get(id);
  if (stored) {
    const key = (await unwrapKeys([stored])).get(stored);
    if (!key) throw new DmKeysUnavailableError(`conversation ${id}: its key does not unwrap`);
    return key;
  }
  const fresh = await newConversationKey();
  if (await dmKeysRepo.setConversationKeyIfMissing(ctx, id, fresh.wrapped)) return fresh.key;
  const lost = cache.get(fresh.wrapped);
  if (lost) drop(fresh.wrapped, lost);
  fresh.key.fill(0);
  const winner = (await conversationKeys(ctx, [id])).get(id);
  if (!winner) throw new DmKeysUnavailableError(`conversation ${id}: no key after a concurrent create`);
  return winner;
}

/** Zero-fill and forget every cached key. Tests, and nothing else. */
export function forgetDmKeys(): void {
  for (const [wrapped, entry] of [...cache]) drop(wrapped, entry);
  pending.clear();
  generation += 1;
}

/** Tests only: move time instead of waiting five minutes. */
export function setKeyClockForTest(next: (() => number) | null): void {
  clock = next ?? Date.now;
}

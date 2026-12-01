import { afterAll, afterEach, beforeEach, describe, expect, it } from "vitest";
import { DmKeysUnavailableError } from "../src/crypto/dm/errors.ts";
import { localProvider, setKeyProviderForTest, type KeyProvider } from "../src/crypto/dm/kek.ts";
import {
  conversationKeys,
  ensureConversationKey,
  forgetDmKeys,
  KEY_CACHE_CAP,
  reportKeys,
  setKeyClockForTest,
  unwrapKeys,
} from "../src/crypto/dm/keys.ts";
import { dmsRepo, notificationsRepo, withData } from "../src/data/index.ts";
import { admin, closeFactories, createGroup, createMembership, createUser } from "./factories.ts";

const local = localProvider(Buffer.alloc(32, 5));
let calls = { newDataKey: 0, unwrapBatches: 0, unwrapped: 0 };
let now = 1_000_000;

function counting(inner: KeyProvider): KeyProvider {
  return {
    name: inner.name,
    newDataKey: async () => {
      calls.newDataKey += 1;
      return inner.newDataKey();
    },
    unwrap: async (wrapped) => {
      calls.unwrapBatches += 1;
      calls.unwrapped += wrapped.length;
      return inner.unwrap(wrapped);
    },
    rewrap: (wrapped) => inner.rewrap(wrapped),
    probe: () => inner.probe(),
  };
}

beforeEach(() => {
  calls = { newDataKey: 0, unwrapBatches: 0, unwrapped: 0 };
  setKeyProviderForTest(counting(local));
  forgetDmKeys();
  now = 1_000_000;
  setKeyClockForTest(() => now);
});

afterEach(() => {
  setKeyProviderForTest(null);
  setKeyClockForTest(null);
  forgetDmKeys();
});

afterAll(closeFactories);

const system = notificationsRepo.withSystemData;

async function conversation(wrapped: string | null = null): Promise<number> {
  const [row] = await admin<{ id: string }[]>`
    INSERT INTO conversations (dek_wrapped) VALUES (${wrapped}) RETURNING id`;
  return Number(row!.id);
}

async function storedWrapped(id: number): Promise<string | null> {
  const [row] = await admin<{ dek_wrapped: string | null }[]>`
    SELECT dek_wrapped FROM conversations WHERE id = ${id}`;
  return row?.dek_wrapped ?? null;
}

describe("conversationKeys", () => {
  it("unwraps a page of conversations in ONE batch, then serves them from the cache for 5 minutes", async () => {
    const ids: number[] = [];
    for (let i = 0; i < 3; i += 1) ids.push(await conversation((await local.newDataKey()).wrapped));

    const first = await system((ctx) => conversationKeys(ctx, ids));
    expect([...first.keys()].sort((a, b) => a - b)).toEqual([...ids].sort((a, b) => a - b));
    expect(calls).toMatchObject({ unwrapBatches: 1, unwrapped: 3 });

    await system((ctx) => conversationKeys(ctx, ids));
    expect(calls.unwrapBatches).toBe(1);

    now += 5 * 60_000 + 1;
    await system((ctx) => conversationKeys(ctx, ids));
    expect(calls.unwrapBatches).toBe(2);
  });

  it("omits a conversation with no key, and one whose key does not unwrap", async () => {
    const none = await conversation(null);
    const broken = await conversation("local:v1:AAAA");
    const keys = await system((ctx) => conversationKeys(ctx, [none, broken]));
    expect(keys.size).toBe(0);
  });

  it("hands out copies: zero-filling the cache never reaches a key a caller holds", async () => {
    const { key, wrapped } = await local.newDataKey();
    const id = await conversation(wrapped);
    const held = (await system((ctx) => conversationKeys(ctx, [id]))).get(id)!;
    forgetDmKeys(); // zero-fills every cached key
    expect(held).toEqual(key);
    held.fill(7); // a caller scribbling on its copy does not poison the cache
    expect((await system((ctx) => conversationKeys(ctx, [id]))).get(id)).toEqual(key);
  });

  it("hands out copies on a cache HIT too, and survives the entry expiring mid-use", async () => {
    const { key, wrapped } = await local.newDataKey();
    const id = await conversation(wrapped);
    await system((ctx) => conversationKeys(ctx, [id])); // miss: now cached
    const hit = (await system((ctx) => conversationKeys(ctx, [id]))).get(id)!;
    expect(calls.unwrapBatches).toBe(1);
    now += 5 * 60_000 + 1;
    await unwrapKeys([wrapped]); // the expired entry is dropped (zero-filled) and re-fetched
    expect(hit).toEqual(key);
  });

  it(`evicts the oldest entry once the cache holds ${KEY_CACHE_CAP} keys`, async () => {
    const wrapped: string[] = [];
    for (let i = 0; i <= KEY_CACHE_CAP; i += 1) wrapped.push((await local.newDataKey()).wrapped);
    await unwrapKeys(wrapped);
    expect(calls.unwrapped).toBe(KEY_CACHE_CAP + 1);
    await unwrapKeys([wrapped[KEY_CACHE_CAP]!]); // the newest is still cached
    expect(calls.unwrapped).toBe(KEY_CACHE_CAP + 1);
    await unwrapKeys([wrapped[0]!]); // the oldest was evicted
    expect(calls.unwrapped).toBe(KEY_CACHE_CAP + 2);
  });
});

describe("unwrapKeys — one unwrap per key in flight", () => {
  it("shares one unwrap between concurrent misses on the same key, and hands each caller its own copy", async () => {
    const { key, wrapped } = await local.newDataKey();
    const results = await Promise.all([unwrapKeys([wrapped]), unwrapKeys([wrapped]), unwrapKeys([wrapped])]);
    expect(calls.unwrapBatches).toBe(1);
    const copies = results.map((r) => r.get(wrapped)!);
    for (const copy of copies) expect(copy).toEqual(key);
    expect(new Set(copies).size).toBe(3);
    copies[0]!.fill(0);
    expect(copies[1]).toEqual(key);
    expect((await unwrapKeys([wrapped])).get(wrapped)).toEqual(key); // a hit now
    expect(calls.unwrapBatches).toBe(1);
  });

  it("asks only for the keys nobody is already unwrapping, and waits for the rest", async () => {
    const [a, b, c] = await Promise.all([local.newDataKey(), local.newDataKey(), local.newDataKey()]);
    const asked: string[][] = [];
    setKeyProviderForTest({
      ...local,
      unwrap: async (wrapped) => {
        asked.push([...wrapped]);
        await new Promise((resolve) => setTimeout(resolve, 10));
        return local.unwrap(wrapped);
      },
    });
    const [first, second] = await Promise.all([
      unwrapKeys([a!.wrapped, b!.wrapped]),
      unwrapKeys([b!.wrapped, c!.wrapped]),
    ]);
    expect(asked).toEqual([[a!.wrapped, b!.wrapped], [c!.wrapped]]);
    expect(first.get(b!.wrapped)).toEqual(b!.key);
    expect(second.get(b!.wrapped)).toEqual(b!.key);
    expect(second.get(c!.wrapped)).toEqual(c!.key);
    expect(first.get(b!.wrapped)).not.toBe(second.get(b!.wrapped));
  });

  it("lets every waiter see the failure, and asks again afterwards", async () => {
    const { key, wrapped } = await local.newDataKey();
    let down = true;
    setKeyProviderForTest({
      ...local,
      unwrap: async (w) => {
        calls.unwrapBatches += 1;
        if (down) throw new DmKeysUnavailableError("stub down");
        return local.unwrap(w);
      },
    });
    const both = await Promise.allSettled([unwrapKeys([wrapped]), unwrapKeys([wrapped])]);
    expect(both.map((r) => r.status)).toEqual(["rejected", "rejected"]);
    expect(calls.unwrapBatches).toBe(1);
    down = false;
    expect((await unwrapKeys([wrapped])).get(wrapped)).toEqual(key);
    expect(calls.unwrapBatches).toBe(2);
  });
});

describe("forgetDmKeys", () => {
  it("is not undone by a batch that was in flight when it ran", async () => {
    const { key, wrapped } = await local.newDataKey();
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    setKeyProviderForTest({
      ...local,
      unwrap: async (w) => {
        calls.unwrapBatches += 1;
        await gate;
        return local.unwrap(w);
      },
    });
    const inFlight = unwrapKeys([wrapped]);
    forgetDmKeys();
    release();
    expect((await inFlight).get(wrapped)).toEqual(key); // its caller still gets the key
    expect((await unwrapKeys([wrapped])).get(wrapped)).toEqual(key);
    expect(calls.unwrapBatches).toBe(2); // a miss: the forgotten cache stayed empty
  });
});

describe("ensureConversationKey", () => {
  it("creates a key for a conversation that has none, exactly once", async () => {
    const id = await conversation(null);
    const key = await system((ctx) => ensureConversationKey(ctx, id));
    expect(key).toHaveLength(32);
    const wrapped = await storedWrapped(id);
    expect(await local.unwrap([wrapped!])).toEqual([key]);
    expect(await system((ctx) => ensureConversationKey(ctx, id))).toEqual(key);
    expect(calls.newDataKey).toBe(1);
  });

  it("gives two concurrent first writers the same key", async () => {
    const id = await conversation(null);
    const [a, b] = await Promise.all([
      system((ctx) => ensureConversationKey(ctx, id)),
      system((ctx) => ensureConversationKey(ctx, id)),
    ]);
    expect(a).toEqual(b);
    expect(await local.unwrap([(await storedWrapped(id))!])).toEqual([a]);
  });

  it("gives the loser of a first-key race the winner's key even when both minted one", async () => {
    // Both writers are held at the provider until both have read NULL, so
    // the race is forced rather than left to timing: two keys are minted,
    // one is stored, and both writers come back with THAT one.
    const id = await conversation(null);
    let release!: () => void;
    const bothMinting = new Promise<void>((resolve) => (release = resolve));
    let minting = 0;
    setKeyProviderForTest({
      ...counting(local),
      newDataKey: async () => {
        calls.newDataKey += 1;
        minting += 1;
        if (minting === 2) release();
        await bothMinting;
        return local.newDataKey();
      },
    });
    const [a, b] = await Promise.all([
      system((ctx) => ensureConversationKey(ctx, id)),
      system((ctx) => ensureConversationKey(ctx, id)),
    ]);
    expect(calls.newDataKey).toBe(2);
    expect(a).toEqual(b);
    expect(await local.unwrap([(await storedWrapped(id))!])).toEqual([a]);
  });

  it("refuses to write under a new key when the stored one does not unwrap", async () => {
    const id = await conversation("local:v1:AAAA");
    await expect(system((ctx) => ensureConversationKey(ctx, id))).rejects.toBeInstanceOf(DmKeysUnavailableError);
    expect(await storedWrapped(id)).toBe("local:v1:AAAA");
  });

  it("is DmKeysUnavailableError — never a fallback — when the provider is down", async () => {
    const id = await conversation(null);
    setKeyProviderForTest({
      ...local,
      newDataKey: () => Promise.reject(new DmKeysUnavailableError("test: provider down")),
    });
    await expect(system((ctx) => ensureConversationKey(ctx, id))).rejects.toBeInstanceOf(DmKeysUnavailableError);
    expect(await storedWrapped(id)).toBeNull();
  });
});

describe("reportKeys — app_dm_report_keys is gated exactly like canModerateGroup", () => {
  /**
   * A moderator is not a participant, so the report's key reaches them only
   * through the SECURITY DEFINER function. Its gate must be the route's
   * (`canModerateGroup`) for every kind of viewer — checked here side by
   * side, so the SQL and the TypeScript cannot drift apart silently.
   */
  it("hands the key to whoever may moderate the report's group, and to nobody else", async () => {
    const parent = await createGroup({ privacyLevel: "private_group" });
    const group = await createGroup({ privacyLevel: "private_group", parentId: parent.id });
    const reporter = await createUser();
    const reported = await createUser();
    for (const u of [reporter, reported]) await createMembership(u.id, group.id);

    const { key, wrapped } = await local.newDataKey();
    const conversationId = await conversation(wrapped);
    const [report] = await admin<{ id: string }[]>`
      INSERT INTO dm_reports (conversation_id, reported_user_id, reported_by_id, group_id)
      VALUES (${conversationId}, ${reported.id}, ${reporter.id}, ${group.id}) RETURNING id`;
    const reportId = Number(report!.id);

    const staff = await createUser({ admin: true });
    const groupAdmin = await createUser();
    await createMembership(groupAdmin.id, group.id, { role: "admin" });
    const moderator = await createUser();
    await createMembership(moderator.id, group.id, { role: "moderator" });
    const parentAdmin = await createUser();
    await createMembership(parentAdmin.id, parent.id, { role: "admin" });
    const parentModerator = await createUser();
    await createMembership(parentModerator.id, parent.id, { role: "moderator" });
    const member = await createUser();
    await createMembership(member.id, group.id);
    const pendingModerator = await createUser();
    await createMembership(pendingModerator.id, group.id, { role: "moderator", status: "pending" });
    const outsider = await createUser();

    const cases: [string, { id: number; isStaff: boolean }, boolean][] = [
      ["platform staff", { id: staff.id, isStaff: true }, true],
      ["group admin", { id: groupAdmin.id, isStaff: false }, true],
      ["group moderator", { id: moderator.id, isStaff: false }, true],
      ["parent admin", { id: parentAdmin.id, isStaff: false }, true],
      ["parent moderator", { id: parentModerator.id, isStaff: false }, false],
      ["plain member", { id: member.id, isStaff: false }, false],
      ["pending moderator", { id: pendingModerator.id, isStaff: false }, false],
      ["outsider", { id: outsider.id, isStaff: false }, false],
    ];
    for (const [who, viewer, allowed] of cases) {
      const [keys, canModerate] = await withData(viewer, async (ctx) => [
        await reportKeys(ctx, [reportId]),
        await dmsRepo.canModerateGroup(ctx, group.id),
      ] as const);
      expect({ who, canModerate }).toEqual({ who, canModerate: allowed });
      expect({ who, got: keys.has(reportId) }).toEqual({ who, got: allowed });
      if (allowed) expect(keys.get(reportId)).toEqual({ conversationId, key });
    }
  });

  it("never hands a report about the viewer to them, however senior, nor anything from a deleted group", async () => {
    const group = await createGroup({ privacyLevel: "private_group" });
    const reporter = await createUser();
    const reportedAdmin = await createUser();
    await createMembership(reporter.id, group.id);
    await createMembership(reportedAdmin.id, group.id, { role: "admin" });
    const moderator = await createUser();
    await createMembership(moderator.id, group.id, { role: "moderator" });

    const conversationId = await conversation((await local.newDataKey()).wrapped);
    const [report] = await admin<{ id: string }[]>`
      INSERT INTO dm_reports (conversation_id, reported_user_id, reported_by_id, group_id)
      VALUES (${conversationId}, ${reportedAdmin.id}, ${reporter.id}, ${group.id}) RETURNING id`;
    const reportId = Number(report!.id);

    const about = await withData({ id: reportedAdmin.id, isStaff: false }, (ctx) => reportKeys(ctx, [reportId]));
    expect(about.size).toBe(0);
    expect((await withData({ id: moderator.id, isStaff: false }, (ctx) => reportKeys(ctx, [reportId]))).size).toBe(1);

    await admin`UPDATE groups SET deleted_at = now() WHERE id = ${group.id}`;
    const deleted = await withData({ id: moderator.id, isStaff: false }, async (ctx) => ({
      keys: await reportKeys(ctx, [reportId]),
      canModerate: await dmsRepo.canModerateGroup(ctx, group.id),
    }));
    expect(deleted.canModerate).toBe(false);
    expect(deleted.keys.size).toBe(0);
  });
});

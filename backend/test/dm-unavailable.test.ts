import { createHash } from "node:crypto";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import type { FastifyInstance } from "fastify";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { DmKeysUnavailableError } from "../src/crypto/dm/errors.ts";
import { setKeyProviderForTest, type KeyProvider } from "../src/crypto/dm/kek.ts";
import { forgetDmKeys } from "../src/crypto/dm/keys.ts";
import { renderDmMetrics } from "../src/crypto/dm/metrics.ts";
import { startMetricsServer } from "../src/lib/metrics-server.ts";
import { settleReferrers } from "../src/modules/uploads/transcode.ts";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  uniq,
  type SeededUser,
} from "./factories.ts";
import { signIn } from "./groups-factories.ts";

/**
 * OPENBAO DOWN (DM spec §5): cached keys keep working until they expire;
 * then DM routes answer 503 `dmUnavailable` and a send writes NOTHING —
 * never a plaintext fallback — while the rest of Theta works.
 */
const down: KeyProvider = {
  name: "openbao",
  newDataKey: () => Promise.reject(new DmKeysUnavailableError("test: OpenBao is down")),
  unwrap: () => Promise.reject(new DmKeysUnavailableError("test: OpenBao is down")),
  rewrap: () => Promise.reject(new DmKeysUnavailableError("test: OpenBao is down")),
  probe: () => Promise.reject(new DmKeysUnavailableError("test: OpenBao is down")),
};

let app: FastifyInstance;
let anna: SeededUser;
let bo: SeededUser;
let conversationId: number;
const cookies = new Map<number, string>();
let keyCounter = 0;

function call(method: "GET" | "POST", url: string, who: SeededUser, payload?: object) {
  return app.inject({
    method,
    url,
    headers: {
      cookie: cookies.get(who.id)!,
      "x-theta-client": "theta-test/1.0",
      ...(method === "POST" ? { "idempotency-key": `down-${++keyCounter}-${uniq("k")}` } : {}),
    },
    ...(payload ? { payload } : {}),
  });
}

const count = async (table: "messages" | "conversations") =>
  (await admin.unsafe<{ n: number }[]>(`SELECT count(*)::int AS n FROM ${table}`))[0]!.n;

beforeAll(async () => {
  app = await buildServer();
  await app.ready();
  anna = await createUser({ name: "Anna" });
  bo = await createUser({ name: "Bo" });
  const group = await createGroup({ privacyLevel: "public_group", slug: uniq("down") });
  for (const user of [anna, bo]) {
    await createMembership(user.id, group.id);
    cookies.set(user.id, await signIn(user.id));
  }
  const res = await call("POST", "/api/v1/conversations", anna, { recipientUserIds: [bo.id], bodyMarkdown: "Hej" });
  expect(res.statusCode, res.body).toBe(201);
  conversationId = res.json<{ data: { id: number } }>().data.id;
});

afterEach(() => setKeyProviderForTest(null));

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("OpenBao unreachable", () => {
  it("keeps serving DMs from the cache while it is warm", async () => {
    setKeyProviderForTest(down);
    const res = await call("GET", `/api/v1/conversations/${conversationId}/messages`, anna);
    expect(res.statusCode, res.body).toBe(200);
  });

  it("answers 503 dmUnavailable once the cache is cold, and a send writes nothing", async () => {
    setKeyProviderForTest(down);
    forgetDmKeys();

    const read = await call("GET", `/api/v1/conversations/${conversationId}/messages`, anna);
    expect(read.statusCode).toBe(503);
    expect(read.json<{ error: { code: string; message: string } }>().error).toMatchObject({
      code: "dmUnavailable",
      message: "Beskeder er midlertidigt utilgængelige",
    });
    expect((await call("GET", "/api/v1/conversations", anna)).statusCode).toBe(503);

    const messagesBefore = await count("messages");
    const conversationsBefore = await count("conversations");
    const sent = await call("POST", `/api/v1/conversations/${conversationId}/messages`, anna, { bodyMarkdown: "Må ikke gemmes" });
    expect(sent.statusCode).toBe(503);
    const started = await call("POST", "/api/v1/conversations", anna, { recipientUserIds: [bo.id], bodyMarkdown: "Heller ikke" });
    expect(started.statusCode).toBe(503);
    expect(await count("messages")).toBe(messagesBefore);
    expect(await count("conversations")).toBe(conversationsBefore);
  });

  it.each([
    ["from before encryption", false],
    ["that already has a key, with the cache cold", true],
  ] as const)("still publishes and notifies a video-only message in a conversation %s", async (_label, keyed) => {
    // What the transcode worker publishes: no words, so nothing to open or
    // seal and no reason to ask OpenBao for the conversation's key — whether
    // it has one yet or not. Run through `settleReferrers`, the worker's own
    // entry point, so it publishes in the worker's data context.
    let id = conversationId;
    if (!keyed) {
      const [conv] = await admin<{ id: string }[]>`
        INSERT INTO conversations (created_by_id) VALUES (${anna.id}) RETURNING id`;
      id = Number(conv!.id);
      await admin`
        INSERT INTO conversation_participants (conversation_id, user_id, state)
        VALUES (${id}, ${anna.id}, 'accepted'), (${id}, ${bo.id}, 'accepted')`;
    }
    const [message] = await admin<{ id: string }[]>`
      INSERT INTO messages (conversation_id, seq, author_id, kind, body_raw, body_html)
      VALUES (${id}, (SELECT coalesce(max(seq), 0) + 1 FROM messages WHERE conversation_id = ${id}),
              ${anna.id}, 'regular', '', '') RETURNING id`;
    const messageId = Number(message!.id);
    const [upload] = await admin<{ id: string }[]>`
      INSERT INTO uploads (user_id, sha1, original_filename, url, extension, content_type, filesize, status)
      VALUES (${anna.id}, ${createHash("sha1").update(uniq("klip")).digest("hex")}, 'klip.mp4',
              ${`/uploads/${uniq("klip")}.mp4`}, 'mp4', 'video/mp4', 1, 'ready') RETURNING id`;
    await admin`
      INSERT INTO message_attachments (message_id, upload_id, position, kind)
      VALUES (${messageId}, ${Number(upload!.id)}, 0, 'video')`;
    setKeyProviderForTest(down);
    forgetDmKeys();

    expect(await settleReferrers(Number(upload!.id))).toEqual({ published: 1, notified: 0 });
    const [row] = await admin<{ published: boolean; keyed: boolean }[]>`
      SELECT m.published_at IS NOT NULL AS published, c.dek_wrapped IS NOT NULL AS keyed
        FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = ${messageId}`;
    expect(row).toEqual({ published: true, keyed });
    const notes = await admin<{ excerpt: string }[]>`
      SELECT data->>'excerpt' AS excerpt FROM notifications
       WHERE user_id = ${bo.id} AND (data->>'message_id')::bigint = ${messageId}`;
    expect(notes).toEqual([{ excerpt: "" }]);
  });

  it("leaves the rest of Theta working", async () => {
    setKeyProviderForTest(down);
    forgetDmKeys();
    expect((await call("GET", "/api/v1/feed", anna)).statusCode).toBe(200);
    expect((await call("GET", "/api/v1/notifications", bo)).statusCode).toBe(200);
  });
});

describe("the /metrics listener", () => {
  it("serves the DM series on its own port, and nothing else", async () => {
    const server = startMetricsServer(0, renderDmMetrics, "127.0.0.1");
    await once(server, "listening");
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      const metrics = await fetch(`${base}/metrics`);
      expect(metrics.status).toBe(200);
      expect(await metrics.text()).toContain("theta_dm_open_failures_total");
      expect((await fetch(`${base}/api/v1/feed`)).status).toBe(404);
    } finally {
      server.close();
    }
  });
});

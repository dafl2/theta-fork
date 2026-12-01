import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { sealField } from "../src/crypto/dm/cipher.ts";
import { DmKeysUnavailableError } from "../src/crypto/dm/errors.ts";
import { dmMetrics, resetDmMetrics } from "../src/crypto/dm/metrics.ts";
import {
  aadOf,
  excerptRef,
  messageRef,
  nameRef,
  openJson,
  openMessageText,
  openName,
  openStoredResponse,
  openText,
  sealJson,
  sealMessageBody,
  sealName,
  sealStoredResponse,
  sealText,
  snapshotRef,
  transcriptRef,
  UNREADABLE_BLOCKS,
  UNREADABLE_HTML,
  UNREADABLE_TEXT,
} from "../src/modules/dms/sealed.ts";
import { notificationsRepo } from "../src/data/index.ts";
import { admin, closeFactories } from "./factories.ts";

afterAll(closeFactories);

const KEY = Buffer.alloc(32, 1);
const OTHER = Buffer.alloc(32, 2);

afterEach(() => {
  resetDmMetrics();
  vi.restoreAllMocks();
});

describe("the AADs are the spec's, verbatim", () => {
  it("names table, row, field and conversation", () => {
    expect(aadOf(messageRef(4711, 12, "body_raw"))).toBe("messages:4711:body_raw:c=12");
    expect(aadOf(messageRef(4711, 12, "action_text"))).toBe("messages:4711:action_text:c=12");
    expect(aadOf(nameRef(12))).toBe("conversations:12:name:c=12");
    expect(aadOf(excerptRef(900, 12))).toBe("notifications:900:excerpt:c=12");
    expect(aadOf(snapshotRef(5, 3, 12))).toBe("dm_reports:5:snapshot:3:c=12");
    expect(aadOf(transcriptRef(77, 12))).toBe("group_bot_traces:77:transcript:c=12");
  });
});

describe("sealText / openText", () => {
  const ref = messageRef(1, 2, "body_raw");

  it("round-trips, and leaves '' as ''", () => {
    const sealed = sealText(KEY, ref, "hej");
    expect(sealed.startsWith("dm1.")).toBe(true);
    expect(openText(KEY, ref, sealed)).toBe("hej");
    expect(sealText(KEY, ref, "")).toBe("");
    expect(openText(KEY, ref, "")).toBe("");
  });

  it("refuses plaintext as an open failure (Release B)", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(openText(KEY, ref, "gammel tekst")).toBe(UNREADABLE_TEXT);
    expect(dmMetrics.openFailures).toBe(1);
  });

  it("refuses plaintext that merely starts with dm1. too", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(openText(KEY, ref, "dm1.foo")).toBe(UNREADABLE_TEXT);
    expect(openName(KEY, 2, "dm1.x")).toBeNull();
    expect(dmMetrics.openFailures).toBe(2);
  });

  it("renders the placeholder for a value that will not open, logs ids only, and counts it", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const sealedForAnotherRow = sealText(KEY, messageRef(99, 2, "body_raw"), "hemmelig");
    expect(openText(KEY, ref, sealedForAnotherRow)).toBe(UNREADABLE_TEXT);
    expect(openText(OTHER, ref, sealText(KEY, ref, "hemmelig"))).toBe(UNREADABLE_TEXT);
    expect(openText(undefined, ref, sealText(KEY, ref, "hemmelig"))).toBe(UNREADABLE_TEXT);
    expect(dmMetrics.openFailures).toBe(3);
    const logged = warn.mock.calls.map((c) => String(c[0])).join("\n");
    expect(logged).toContain("messages.body_raw id=1 conversation=2");
    expect(logged).not.toContain("hemmelig");
    expect(logged).not.toContain("dm1.");
  });
});

describe("jsonb fields", () => {
  const ref = messageRef(1, 2, "body_blocks");
  const blocks = [{ type: "paragraph", content: [{ type: "text", text: "hej" }] }];

  it("seals to {enc} and opens back", () => {
    const sealed = sealJson(KEY, ref, blocks);
    expect(sealed).toEqual({ enc: expect.stringMatching(/^dm1\./) });
    expect(openJson(KEY, ref, sealed, UNREADABLE_BLOCKS)).toEqual(blocks);
  });

  it("gives the fallback for a plaintext array or one that will not open, and keeps the scrub's []", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(openJson(KEY, ref, blocks, UNREADABLE_BLOCKS)).toEqual(UNREADABLE_BLOCKS);
    expect(openJson(KEY, ref, [], UNREADABLE_BLOCKS)).toEqual([]);
    expect(openJson(OTHER, ref, sealJson(KEY, ref, blocks), UNREADABLE_BLOCKS)).toEqual(UNREADABLE_BLOCKS);
  });
});

describe("message rows", () => {
  it("seals every body field under its own AAD and opens them", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const body = {
      bodyRaw: "*hej*",
      bodyHtml: "<p><em>hej</em></p>",
      bodyBlocks: [{ type: "paragraph" as const, content: [{ type: "text" as const, text: "hej" }] }],
    };
    const sealed = sealMessageBody(KEY, 7, 3, body);
    expect(sealed.bodyRaw).toMatch(/^dm1\./);
    expect(sealed.bodyHtml).toMatch(/^dm1\./);
    // The html may not be opened as the raw body: the field is in the AAD.
    expect(openText(KEY, messageRef(7, 3, "body_raw"), sealed.bodyHtml)).toBe(UNREADABLE_TEXT);
    expect(openMessageText(KEY, 7, 3, { ...sealed, actionText: null })).toEqual({ ...body, actionText: null });
  });

  it("uses the HTML and block placeholders for an html/blocks field that will not open", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const sealed = sealMessageBody(KEY, 7, 3, { bodyRaw: "a", bodyHtml: "<p>a</p>", bodyBlocks: [] });
    const opened = openMessageText(OTHER, 7, 3, sealed);
    expect(opened.bodyHtml).toBe(UNREADABLE_HTML);
    expect(opened.bodyBlocks).toEqual(UNREADABLE_BLOCKS);
  });
});

describe("conversation names", () => {
  it("round-trip, keep NULL, and open to NULL (the participant fallback) when broken", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(openName(KEY, 12, sealName(KEY, 12, "Loppemarkedet"))).toBe("Loppemarkedet");
    expect(sealName(KEY, 12, null)).toBeNull();
    expect(openName(KEY, 13, sealName(KEY, 12, "Loppemarkedet"))).toBeNull();
    expect(sealField(KEY, aadOf(nameRef(12)), "x")).toMatch(/^dm1\./);
  });
});

describe("idempotent replays of DM responses", () => {
  const system = notificationsRepo.withSystemData;

  async function conversation(): Promise<number> {
    const [row] = await admin<{ id: string }[]>`INSERT INTO conversations DEFAULT VALUES RETURNING id`;
    return Number(row!.id);
  }

  it("seals under the conversation's key, opens for the same user and key, and refuses any other", async () => {
    const conversationId = await conversation();
    const body = { data: { id: 1, body: "hemmelig" } };
    const where = { userId: 7, key: "abc/123" };
    const stored = await system((ctx) => sealStoredResponse(ctx, { ...where, conversationId }, body));
    expect(stored).toEqual({ enc: expect.stringMatching(/^dm1\./), c: conversationId });
    expect(JSON.stringify(stored)).not.toContain("hemmelig");
    expect(await system((ctx) => openStoredResponse(ctx, stored, where))).toEqual(body);
    await expect(
      system((ctx) => openStoredResponse(ctx, stored, { ...where, userId: 8 })),
    ).rejects.toBeInstanceOf(DmKeysUnavailableError);
    await expect(
      system((ctx) => openStoredResponse(ctx, { ...(stored as object), c: "x" }, where)),
    ).rejects.toBeInstanceOf(DmKeysUnavailableError);
  });

  it("replays a body that is not sealed (a non-DM route's) as it is", async () => {
    const body = { data: { id: 1 } };
    expect(await system((ctx) => openStoredResponse(ctx, body, { userId: 7, key: "k" }))).toBe(body);
  });
});

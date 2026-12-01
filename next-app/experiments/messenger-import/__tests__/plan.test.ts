import { describe, expect, it } from "vitest";
import { planImport } from "../plan";
import { suggestMapping, suggestMember } from "../mapping";
import type { EntryIndex } from "../lib/threads";
import type { ImportThread } from "../lib/types";

/**
 * WHAT LEAVES THE BROWSER, decided before anything does: which files go, which
 * are skipped and why, and the first guess at who is who.
 */

const LIMITS = {
  authorizedExtensions: ["jpg", "mp4", "pdf"],
  videoExtensions: ["mp4"],
  maxImageSizeKb: 10,
  maxVideoSizeKb: 100,
  maxAttachmentSizeKb: 50,
};

function indexOf(sizes: Record<string, number>): EntryIndex {
  return new Map(
    Object.entries(sizes).map(([path, size]) => [
      path,
      { archive: {} as never, entry: { path, size, compressedSize: size, method: 0, flags: 0, offset: 0 } },
    ]),
  );
}

const thread: ImportThread = {
  source: "facebook",
  key: "inbox/x",
  title: "X",
  participants: ["Anna", "Bo"],
  messages: [
    { sender: "Anna", sentAt: 1_600_000_000_001, text: "hej", media: [{ path: "p/1.jpg", kind: "image" }], reactions: [{ actor: "Cecilie", emoji: "❤️" }] },
    { sender: "Bo", sentAt: 1_600_000_000_002, text: null, media: [{ path: "p/1.jpg", kind: "image" }, { path: "v/big.mp4", kind: "video" }], reactions: [] },
    { sender: "Bo", sentAt: 1_600_000_000_003, text: "se", media: [{ path: "f/a.docx", kind: "file" }, { path: "p/huge.jpg", kind: "image" }, { path: "p/gone.jpg", kind: "image" }], reactions: [] },
  ],
};

const index = indexOf({ "p/1.jpg": 2048, "v/big.mp4": 50 * 1024, "f/a.docx": 10, "p/huge.jpg": 20 * 1024 });

describe("planImport", () => {
  it("sends each file once, and says why the others stay behind", () => {
    const plan = planImport(thread, index, new Set(["image", "video", "audio", "file"]), LIMITS);
    expect(plan.files.map((f) => f.path).sort()).toEqual(["p/1.jpg", "v/big.mp4"]);
    expect(plan.bytes).toBe(2048 + 50 * 1024);
    expect(Object.fromEntries(plan.skipped.map((s) => [s.path, s.reason]))).toEqual({
      "f/a.docx": "type",
      "p/huge.jpg": "size",
      "p/gone.jpg": "missing",
    });
    // A message keeps only the files that go, and keeps its text either way.
    expect(plan.items[2]).toMatchObject({ idx: 2, text: "se", media: [] });
    expect(plan.items[1]!.media).toHaveLength(2);
  });

  it("keeps a file the draft already has, even when its zip part was not picked this time", () => {
    const plan = planImport(thread, index, new Set(["image", "video", "audio", "file"]), LIMITS, new Set(["p/gone.jpg"]));
    expect(plan.skipped.map((s) => s.path)).not.toContain("p/gone.jpg");
    expect(plan.items[2]!.media.map((m) => m.path)).toContain("p/gone.jpg");
  });

  it("leaves out a kind the admin unticked", () => {
    const plan = planImport(thread, index, new Set(["image"]), LIMITS);
    expect(plan.files.map((f) => f.path)).toEqual(["p/1.jpg"]);
    expect(plan.skipped).toContainEqual({ path: "v/big.mp4", reason: "notKept" });
  });

  it("names every sender and every reactor once", () => {
    expect(planImport(thread, index, new Set(), LIMITS).authors).toEqual(["Anna", "Bo", "Cecilie"]);
  });
});

describe("planImport, against the server's limits", () => {
  it("cuts what is too long, rounds the time and leaves out what cannot be dated", () => {
    const odd: ImportThread = {
      ...thread,
      messages: [
        { sender: "x".repeat(300), sentAt: 1_600_000_000_000.4, text: "y".repeat(25_000), media: [], reactions: [] },
        { sender: "Anna", sentAt: Date.UTC(1999, 0, 1), text: "før Facebook", media: [], reactions: [] },
        { sender: "Anna", sentAt: Date.now() + 30 * 86_400_000, text: "fremtiden", media: [], reactions: [] },
      ],
    };
    const plan = planImport(odd, index, new Set(), LIMITS);
    expect(plan.items).toHaveLength(1);
    expect(plan.items[0]).toMatchObject({ idx: 0, sentAt: 1_600_000_000_000 });
    expect(plan.items[0]!.sender).toHaveLength(200);
    expect(plan.items[0]!.text).toHaveLength(20_000);
    expect(plan.undated).toBe(2);
  });

  it("caps a voice message (.mp4) as the video it is to the server", () => {
    const voice: ImportThread = {
      ...thread,
      messages: [{ sender: "Bo", sentAt: 1_600_000_000_000, text: null, media: [{ path: "a/voice.mp4", kind: "audio" }], reactions: [] }],
    };
    const plan = planImport(voice, indexOf({ "a/voice.mp4": 80 * 1024 }), new Set(["audio"]), LIMITS);
    expect(plan.files).toEqual([{ path: "a/voice.mp4", kind: "audio", size: 80 * 1024 }]);
  });
});

describe("suggestMember", () => {
  const members = [
    { id: 1, name: "Esther Lindholm" },
    { id: 2, name: "Søren Kjær" },
    { id: 3, name: "Anna Hansen" },
    { id: 4, name: "Anna Marie Hansen" },
    { id: 5, name: "José Ruiz" },
  ];

  it("matches a name ignoring case and accents", () => {
    expect(suggestMember("søren KJÆR", members)).toBe(2);
    expect(suggestMember("Jose Ruiz", members)).toBe(5);
  });

  it("matches first and last name past a middle name — when only one member fits", () => {
    expect(suggestMember("Esther Marie Lindholm", members)).toBe(1);
    expect(suggestMember("Anna Sofie Hansen", members)).toBeNull();
  });

  it("never gives one member to two names", () => {
    expect(suggestMapping(["Søren Kjær", "søren kjær"], members)).toEqual({ "Søren Kjær": 2, "søren kjær": null });
  });
});

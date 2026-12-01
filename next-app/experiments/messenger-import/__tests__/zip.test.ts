import { describe, it, expect } from "vitest";
import { openZip } from "../lib/zip";
import { makeZip } from "./makeZip";

/**
 * THE ZIP READER is what stands between a member's 2 GB export and the
 * import: if it misreads an offset, the wrong bytes upload as a photo and
 * nothing errors. Each case below is a shape a real writer produces.
 */

const BIG_TEXT = "Hej med dig, æøå! ".repeat(500);

describe("openZip", () => {
  it("lists files and skips directories", async () => {
    const zip = await openZip(
      makeZip([{ path: "messages/" }, { path: "messages/a.txt", data: "a" }, { path: "b.bin", data: "bb" }]),
      "part1.zip",
    );
    expect(zip.name).toBe("part1.zip");
    expect(zip.entries.map((e) => [e.path, e.size])).toEqual([
      ["messages/a.txt", 1],
      ["b.bin", 2],
    ]);
  });

  it("reads stored and deflated entries", async () => {
    const zip = await openZip(
      makeZip([
        { path: "stored.txt", data: BIG_TEXT },
        { path: "deflated.txt", data: BIG_TEXT, deflate: true },
      ]),
    );
    const [stored, deflated] = zip.entries;
    expect(stored.method).toBe(0);
    expect(deflated.method).toBe(8);
    expect(deflated.compressedSize).toBeLessThan(deflated.size);
    expect(await zip.readText(stored)).toBe(BIG_TEXT);
    expect(await zip.readText(deflated)).toBe(BIG_TEXT);
  });

  it("reads binary bytes exactly", async () => {
    const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
    const zip = await openZip(makeZip([{ path: "x.jpg", data: bytes, deflate: true }]));
    const out = new Uint8Array(await (await zip.readEntry(zip.entries[0])).arrayBuffer());
    expect(out).toEqual(bytes);
  });

  it("follows ZIP64 records when the 32-bit fields are saturated", async () => {
    const zip = await openZip(
      makeZip(
        [
          { path: "one.txt", data: "first" },
          { path: "two.txt", data: BIG_TEXT, deflate: true },
        ],
        { zip64: true },
      ),
    );
    expect(zip.entries.map((e) => e.path)).toEqual(["one.txt", "two.txt"]);
    expect(zip.entries[1].size).toBe(new TextEncoder().encode(BIG_TEXT).length);
    expect(await zip.readText(zip.entries[0])).toBe("first");
    expect(await zip.readText(zip.entries[1])).toBe(BIG_TEXT);
  });

  it("finds the data from the LOCAL header's extra length, not the central one", async () => {
    const zip = await openZip(
      makeZip([
        { path: "padded.txt", data: "after the padding", localExtra: 28 },
        { path: "next.txt", data: "still aligned", deflate: true, localExtra: 9 },
      ]),
    );
    expect(await zip.readText(zip.entries[0])).toBe("after the padding");
    expect(await zip.readText(zip.entries[1])).toBe("still aligned");
  });

  it("refuses encrypted entries and unknown methods with a clear error", async () => {
    const zip = await openZip(
      makeZip([
        { path: "secret.txt", data: "x", flags: 1 },
        { path: "bzip.txt", data: "x", method: 12 },
      ]),
    );
    await expect(zip.readEntry(zip.entries[0])).rejects.toThrow(/encrypted/);
    await expect(zip.readEntry(zip.entries[1])).rejects.toThrow(/unsupported compression method 12/);
  });

  it("says so when the file is not a zip", async () => {
    await expect(openZip(new Blob(["not a zip at all"]), "notes.txt")).rejects.toThrow(/notes\.txt: not a zip/);
  });
});

describe("an archive comment", () => {
  it("is not mistaken for the end record when it contains the record's signature", async () => {
    const plain = new Uint8Array(await makeZip([{ path: "a.txt", data: "a" }]).arrayBuffer());
    // A 22-byte comment that starts like an end record but cannot be one.
    const comment = new Uint8Array(22).fill(0xff);
    comment.set([0x50, 0x4b, 0x05, 0x06]);
    const withComment = new Uint8Array(plain.length + comment.length);
    withComment.set(plain);
    withComment.set(comment, plain.length);
    new DataView(withComment.buffer).setUint16(plain.length - 2, comment.length, true);
    const zip = await openZip(new Blob([withComment]));
    expect(zip.entries.map((e) => e.path)).toEqual(["a.txt"]);
  });
});

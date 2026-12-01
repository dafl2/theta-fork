import { describe, it, expect } from "vitest";
import { buildEntryIndex, discoverThreads, duplicateParts, loadThread, loadThreadHeader, mediaStats } from "../lib/threads";
import { openZip } from "../lib/zip";
import { makeZip } from "./makeZip";

/**
 * MEDIA AND MESSAGES IN DIFFERENT PARTS is the normal case for a big export,
 * not an edge case: Meta packs parts by size, so one thread's message_1.json
 * can land in part 2 while its photos and its message_2.json are in part 1.
 */

const DIR = "your_facebook_activity/messages/inbox/haveklubben_42";

const message1 = {
  participants: [{ name: "Anna Testesen" }, { name: "Bo PrÃ¸ve" }],
  title: "Haveklubben",
  messages: [
    { sender_name: "Anna Testesen", timestamp_ms: 3000, content: "Ny", photos: [{ uri: `${DIR}/photos/lost.jpg` }] },
    { sender_name: "Bo PrÃ¸ve", timestamp_ms: 2000, photos: [{ uri: `${DIR}/photos/1.jpg` }] },
  ],
};
const message2 = {
  participants: message1.participants,
  messages: [{ sender_name: "Anna Testesen", timestamp_ms: 1000, content: "Gammel" }],
};

async function splitExport() {
  const part1 = await openZip(
    makeZip([
      { path: `${DIR}/photos/1.jpg`, data: new Uint8Array(1234) },
      { path: `${DIR}/message_2.json`, data: JSON.stringify(message2), deflate: true },
      { path: "your_facebook_activity/profile/profile.json", data: "{}" },
    ]),
    "part1.zip",
  );
  const part2 = await openZip(
    makeZip([
      { path: `${DIR}/message_1.json`, data: JSON.stringify(message1), deflate: true },
      { path: "your_facebook_activity/messages/archived_threads/gammel_7/message_1.json", data: JSON.stringify(message2) },
    ]),
    "part2.zip",
  );
  return [part1, part2];
}

describe("threads across a split export", () => {
  it("finds each thread once, from paths, with its files in merge order", async () => {
    const { threads, htmlOnly } = await discoverThreads(await splitExport());
    expect(htmlOnly).toBe(false);
    expect(threads).toHaveLength(2);
    expect(threads[0]).toEqual({
      source: "facebook",
      key: DIR,
      title: "haveklubben",
      participants: [],
      jsonPaths: [`${DIR}/message_1.json`, `${DIR}/message_2.json`],
      mediaDir: DIR,
    });
  });

  it("reads the header from the first file only", async () => {
    const archives = await splitExport();
    const { threads } = await discoverThreads(archives);
    expect(await loadThreadHeader(archives, threads[0])).toEqual({
      title: "Haveklubben",
      participants: ["Anna Testesen", "Bo Prøve"],
      messageCountEstimate: 4,
    });
  });

  it("loads the whole thread and counts media, naming what no part holds", async () => {
    const archives = await splitExport();
    const { threads } = await discoverThreads(archives);
    const thread = await loadThread(archives, threads[0]);
    expect(thread.messages.map((m) => m.sentAt)).toEqual([1000, 2000, 3000]);

    const stats = mediaStats(thread, buildEntryIndex(archives));
    expect(stats.image).toEqual({ count: 2, bytes: 1234, missing: [`${DIR}/photos/lost.jpg`] });
    expect(stats.video).toEqual({ count: 0, bytes: 0, missing: [] });
  });

  it("lets a later part win a duplicate path", async () => {
    const a = await openZip(makeZip([{ path: "x.txt", data: "old" }]), "a");
    const b = await openZip(makeZip([{ path: "x.txt", data: "new" }]), "b");
    expect(buildEntryIndex([a, b]).get("x.txt")!.archive.name).toBe("b");
  });

  it("names a part picked twice under another name, and nothing else", async () => {
    const [part1, part2] = await splitExport();
    const again = { ...part2, name: "part2 (1).zip" };
    expect(duplicateParts([part1, part2, again])).toEqual([["part2.zip", "part2 (1).zip"]]);
    expect(duplicateParts([part1, part2])).toEqual([]);
  });
});

describe("other export shapes", () => {
  it("flags an HTML-only export", async () => {
    const zip = await openZip(makeZip([{ path: `${DIR}/message_1.html`, data: "<html></html>" }]));
    expect(await discoverThreads([zip])).toEqual({ threads: [], htmlOnly: true });
  });
});

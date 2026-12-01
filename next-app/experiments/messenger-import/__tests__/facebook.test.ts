import { describe, it, expect } from "vitest";
import { emojiForm, fixMojibake, isSystemLine, parseFacebookThread, type FbFile } from "../lib/facebook";

/**
 * THE CLASSIC EXPORT has no message `type`, so everything that is not a
 * member speaking — calls, unsent messages, "X left the group." — is told
 * apart by what it carries. A mistake here either seeds a group's chat with
 * noise or, worse, silently drops something a member actually wrote.
 */

/** What Meta does to every string: UTF-8 bytes written out as latin-1. */
function mangle(s: string): string {
  return String.fromCharCode(...new TextEncoder().encode(s));
}

const KEY = "your_facebook_activity/messages/inbox/testgruppe_123";
const DIR = `${KEY}/`;

describe("fixMojibake", () => {
  it("repairs Danish letters and emoji", () => {
    expect(fixMojibake("Ã¦Ã¸Ã¥")).toBe("æøå");
    expect(fixMojibake(mangle("Rødgrød med fløde"))).toBe("Rødgrød med fløde");
    expect(fixMojibake("ð\u009f\u0091\u008d")).toBe("👍");
  });

  it("leaves plain ASCII and already-correct text alone", () => {
    expect(fixMojibake("Hello there")).toBe("Hello there");
    expect(fixMojibake("Fint 👍 æøå")).toBe("Fint 👍 æøå");
    // Latin-1 that is not valid UTF-8 was real latin-1 text.
    expect(fixMojibake("café")).toBe("café");
  });
});

describe("isSystemLine", () => {
  it.each([
    "Anna Testesen left the group.",
    "A contact left the group.",
    "Anna Testesen added Bo Prøve to the group.",
    "Anna Testesen created the group.",
    "Anna Testesen named the group Haveklubben.",
    "Bo Prøve changed the group photo.",
    "Anna Testesen removed Bo Prøve from the group.",
    "Bo Prøve joined the video call.",
    "Bo Prøve started an audio call.",
    "The video call ended.",
    "You're now friends with Bo Prøve.",
    "Anna Testesen set the nickname for Bo Prøve to Bobo.",
    "Bo Prøve set your nickname to Annie.",
    "Anna Testesen changed the theme to Ocean.",
    "Anna Testesen set the emoji to 🌱.",
    "Bo Prøve pinned a message.",
    "Bo Prøve reacted ❤ to your message",
    "You missed a call from Bo Prøve.",
    "Anna Testesen forlod gruppen.",
    "Anna Testesen tilføjede Bo Prøve til gruppen.",
    "Videoopkaldet sluttede.",
    "I er nu venner på Facebook",
  ])("drops %j", (line) => {
    expect(isSystemLine(line, false)).toBe(true);
  });

  it.each([
    "I left the group chat open",
    "I think Mads left the group.",
    "Vi navngav gruppen efter hunden",
    "Who created the group chat? Thanks!",
    "We started a call for volunteers on Saturday",
    "Did you see I added photos to the group album",
    "Hun reagerede med vrede",
    "left the group.",
  ])("keeps %j", (line) => {
    expect(isSystemLine(line, false)).toBe(false);
  });

  it("treats 'sent an attachment.' as a line only when nothing is attached", () => {
    expect(isSystemLine("Bo Prøve sent an attachment.", false)).toBe(true);
    expect(isSystemLine("Bo Prøve sent an attachment.", true)).toBe(false);
  });
});

describe("parseFacebookThread", () => {
  const anna = mangle("Anna Æblesen");
  const bo = "Bo Prøve";

  // Each file newest first; message_1 holds the newest messages.
  const message1: FbFile = {
    participants: [{ name: anna }, { name: bo }],
    title: mangle("Haveklubben 🌱"),
    messages: [
      { sender_name: anna, timestamp_ms: 5000, content: "Ses i morgen", reactions: [{ actor: bo, reaction: "ð\u009f\u0091\u008d" }] },
      { sender_name: bo, timestamp_ms: 4000, content: "Look https://example.org/x", share: { link: "https://example.org/x" } },
      { sender_name: bo, timestamp_ms: 4000, share: { link: "https://example.org/y" }, content: "Read this" },
      { sender_name: anna, timestamp_ms: 3500, sticker: { uri: `${DIR}stickers/1.png` } },
      { sender_name: anna, timestamp_ms: 3400, content: "Anna Æblesen left the group." },
      { sender_name: bo, timestamp_ms: 3300, content: "oops", is_unsent: true },
      { sender_name: bo, timestamp_ms: 3200, content: "Bo Prøve started a call.", call_duration: 120 },
    ],
  };
  const message2: FbFile = {
    participants: [{ name: anna }, { name: bo }],
    messages: [
      { sender_name: bo, timestamp_ms: 2000, photos: [{ uri: `${DIR}photos/1.jpg` }], gifs: [{ uri: `${DIR}gifs/2.gif` }] },
      { sender_name: anna, timestamp_ms: 2000, videos: [{ uri: `${DIR}videos/3.mp4` }], audio_files: [{ uri: `${DIR}audio/4.mp4` }], files: [{ uri: `${DIR}files/5.pdf` }] },
      { sender_name: anna, timestamp_ms: 1000, content: mangle("Første besked") },
    ],
  };

  const thread = parseFacebookThread(KEY, [
    { path: `${DIR}message_1.json`, json: message1 },
    { path: `${DIR}message_2.json`, json: message2 },
  ]);

  it("merges every message_N file into one ascending, stable timeline", () => {
    expect(thread.messages.map((m) => [m.sentAt, m.text?.split("\n")[0] ?? m.media[0].path.split("/").pop()])).toEqual([
      [1000, "Første besked"],
      [2000, "3.mp4"],
      [2000, "1.jpg"],
      [4000, "Read this"],
      [4000, "Look https://example.org/x"],
      [5000, "Ses i morgen"],
    ]);
  });

  it("fixes names, title and reactions", () => {
    expect(thread.source).toBe("facebook");
    expect(thread.key).toBe(KEY);
    expect(thread.title).toBe("Haveklubben 🌱");
    expect(thread.participants).toEqual(["Anna Æblesen", "Bo Prøve"]);
    expect(thread.messages[0].sender).toBe("Anna Æblesen");
    expect(thread.messages.at(-1)!.reactions).toEqual([{ actor: "Bo Prøve", emoji: "👍" }]);
  });

  it("gives Messenger's text heart the emoji form Theta's heart has", () => {
    expect(emojiForm("\u2764")).toBe("\u2764\uFE0F");
    expect(emojiForm("\u2764\uFE0F")).toBe("\u2764\uFE0F");
    expect(emojiForm("👍")).toBe("👍");
    expect(emojiForm("😂")).toBe("😂");
    expect(emojiForm("👍🏽")).toBe("👍🏽");
  });

  it("appends a shared link only when the text lacks it", () => {
    expect(thread.messages[3].text).toBe("Read this\nhttps://example.org/y");
    expect(thread.messages[4].text).toBe("Look https://example.org/x");
  });

  it("maps media kinds, gifs as images, and keeps the uri verbatim", () => {
    expect(thread.messages[1].media).toEqual([
      { path: `${DIR}videos/3.mp4`, kind: "video" },
      { path: `${DIR}audio/4.mp4`, kind: "audio" },
      { path: `${DIR}files/5.pdf`, kind: "file" },
    ]);
    expect(thread.messages[2].media).toEqual([
      { path: `${DIR}photos/1.jpg`, kind: "image" },
      { path: `${DIR}gifs/2.gif`, kind: "image" },
    ]);
  });

  it("drops stickers, system lines, unsent messages and calls", () => {
    expect(thread.messages).toHaveLength(6);
  });

  it("names an untitled thread after its participants", () => {
    const t = parseFacebookThread(KEY, [{ path: `${DIR}message_1.json`, json: { ...message2, title: "" } }]);
    expect(t.title).toBe("Anna Æblesen, Bo Prøve");
  });

  it("resolves an older export's messages/-relative uri against the JSON's prefix", () => {
    const t = parseFacebookThread(KEY, [
      {
        path: `${DIR}message_1.json`,
        json: { messages: [{ sender_name: bo, timestamp_ms: 1, photos: [{ uri: "messages/inbox/testgruppe_123/photos/9.jpg" }] }] },
      },
    ]);
    expect(t.messages[0].media[0].path).toBe(`${DIR}photos/9.jpg`);
  });
});

describe("a message with no sender", () => {
  it("is attributed to Facebook's own name for a deleted account, not to nobody", () => {
    const thread = parseFacebookThread("inbox/x_1", [
      {
        path: "your_facebook_activity/messages/inbox/x_1/message_1.json",
        json: { participants: [], title: "X", messages: [{ timestamp_ms: 1_600_000_000_000, content: "hej" }] },
      },
    ]);
    expect(thread.messages[0]?.sender).toBe("Facebook user");
  });
});

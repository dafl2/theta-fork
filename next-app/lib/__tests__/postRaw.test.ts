import { describe, it, expect } from "vitest";
import {
  previewSrc,
  moveItem,
  kindForFile,
  type Attachment,
} from "../postRaw";

/**
 * WHAT WENT WITH THE COMPOSER PATH
 *
 * `parsePostBody` had ten cases here — pulling `![a.jpg|800x600](upload://…)`
 * tokens out of a body, keeping their order, telling a plain link from an
 * upload link, tidying the whitespace they left behind, and round-tripping an
 * unusual token verbatim so an edit could not quietly rewrite it.
 *
 * None of it describes a behaviour the product still has. Attachments are ROWS
 * on the request and rows on the response (§1.12): an editor is seeded from
 * `post.attachments`, so there is no body to parse and no token to preserve.
 * The ORDERING assertion is the one behaviour that survived the move, and it
 * has moved with it — `useAttachments().uploadIds` is what the write sends, in
 * tray order, and `moveItem` below is still what reorders the tray.
 *
 * `imagePreviewUrl` is gone too: it mapped `upload://BASE62.ext` onto
 * `/uploads/short-url/…`, and neither form exists on the v1 wire.
 *
 * `buildPostBody` and `attachmentMarkdown` had eight cases here and are gone
 * with the same argument, one batch later. They existed for the DM composer
 * and the event-discussion composer, the last two writers of a legacy body;
 * both send `attachments` rows now, so the functions have no caller and the
 * `markdown` field they read has no writer. The ordering behaviour they were
 * asserting — "attachments are written in tray order" — is `moveItem`'s, and
 * `moveItem` is still tested below.
 */

function att(over: Partial<Attachment> = {}): Attachment {
  return {
    id: "1",
    kind: "image",
    name: "a",
    status: "ready",
    url: "upload://a.jpg",
    ...over,
  };
}

describe("kindForFile", () => {
  const file = (type: string) => new File([""], "f", { type });

  it("classifies by mime type", () => {
    expect(kindForFile(file("image/png"))).toBe("image");
    expect(kindForFile(file("video/mp4"))).toBe("video");
    expect(kindForFile(file("application/pdf"))).toBe("file");
    expect(kindForFile(file(""))).toBe("file");
  });
});

describe("previewSrc", () => {
  it("prefers the local object URL while one exists", () => {
    expect(previewSrc(att({ preview: "blob:local", url: "/media/9/original" }))).toBe("blob:local");
  });

  /**
   * The server url is READ, never stored. A protected-tier media url is signed
   * and hour-rounded, so a copy kept anywhere that outlives the window — local
   * storage, a service-worker cache, a React `key` — is a copy that 403s later.
   */
  it("falls back to the document's url, taken fresh each render", () => {
    expect(previewSrc(att({ preview: undefined, url: "/api/v1/media/9/original?sig=abc" }))).toBe(
      "/api/v1/media/9/original?sig=abc"
    );
  });
});

describe("moveItem", () => {
  const list = ["a", "b", "c"];

  it("moves an item later", () => {
    expect(moveItem(list, 0, 2)).toEqual(["b", "c", "a"]);
  });

  it("moves an item earlier", () => {
    expect(moveItem(list, 2, 1)).toEqual(["a", "c", "b"]);
  });

  it("ignores moves past either end", () => {
    expect(moveItem(list, 0, -1)).toBe(list);
    expect(moveItem(list, 2, 3)).toBe(list);
  });
});

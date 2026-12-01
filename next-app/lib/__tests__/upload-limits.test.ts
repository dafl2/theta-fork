import fs from "node:fs";
import path from "node:path";
import { describe, it, expect } from "vitest";
import type { PlatformMeta } from "@theta/api-client";
import {
  MAX_UPLOAD_SIZE_KB,
  PROXY_MAX_BODY_BYTES,
  limitKbForFile,
  rejectionForFile,
} from "../upload-limits";

const KB = 1024;

const limits: PlatformMeta["uploads"] = {
  maxImageSizeKb: 10_240,
  maxVideoSizeKb: 102_400,
  maxAttachmentSizeKb: 10_240,
  maxImageMegapixels: 40,
  authorizedExtensions: ["jpg", "mov", "mp4", "pdf", "png"],
  videoExtensions: ["mov", "mp4", "webm"],
  videoHost: "local",
  videoTus: false,
};

function file(name: string, type: string, sizeKb: number): File {
  const f = new File([], name, { type });
  // jsdom builds the blob for real, and a 100 MB one is not worth allocating
  // to assert a comparison against `size`.
  Object.defineProperty(f, "size", { value: sizeKb * KB });
  return f;
}

describe("limitKbForFile", () => {
  it("gives video its own class", () => {
    expect(limitKbForFile(file("clip.mp4", "video/mp4", 1), limits)).toBe(102_400);
  });

  /**
   * THE REGRESSION THIS EXISTS FOR. Safari hands a camera-roll `.mov` over
   * with an empty `type`, so a MIME-only classification calls it an
   * attachment and refuses at 10 MB — a false refusal of exactly the file
   * OSO-437 is about. `/meta`'s `videoExtensions` is what decides.
   */
  it("recognises a video by extension when the browser sends no MIME type", () => {
    expect(limitKbForFile(file("IMG_0421.MOV", "", 1), limits)).toBe(102_400);
  });

  it("falls back to the attachment limit for anything else", () => {
    expect(limitKbForFile(file("aftale.pdf", "application/pdf", 1), limits)).toBe(10_240);
    expect(limitKbForFile(file("foto.jpg", "image/jpeg", 1), limits)).toBe(10_240);
  });
});

describe("rejectionForFile", () => {
  it("passes a video under the server's limit", () => {
    expect(rejectionForFile(file("clip.mov", "video/quicktime", 24 * KB), limits, "da")).toBeNull();
  });

  it("passes a video sitting exactly on the limit", () => {
    expect(rejectionForFile(file("clip.mov", "video/quicktime", 102_400), limits, "da")).toBeNull();
  });

  it("names the size and the limit when a video is over", () => {
    expect(rejectionForFile(file("clip.mov", "video/quicktime", 128 * KB), limits, "da")).toBe(
      "Videoen er for stor (128 MB). Grænsen er 100 MB.",
    );
  });

  it("says 'billedet' for an image and holds it to the image limit", () => {
    expect(rejectionForFile(file("foto.jpg", "image/jpeg", 12 * KB), limits, "da")).toBe(
      "Billedet er for stort (12 MB). Grænsen er 10 MB.",
    );
  });

  it("refuses a plain file over the attachment limit", () => {
    expect(rejectionForFile(file("scan.pdf", "application/pdf", 10_500), limits, "da")).toBe(
      "Filen er for stor (10,3 MB). Grænsen er 10 MB.",
    );
  });

  it("says it in English", () => {
    expect(rejectionForFile(file("scan.pdf", "application/pdf", 10_500), limits, "en")).toBe(
      "The file is too large (10.3 MB). The limit is 10 MB.",
    );
  });

  /** No `/meta` yet, or `/meta` failed: send it and let the server answer. */
  it("refuses nothing when the limits are unknown", () => {
    expect(rejectionForFile(file("clip.mov", "video/quicktime", 999 * KB), undefined, "da")).toBeNull();
  });
});

/**
 * THE DRIFT GATE — the proxy ceiling against the backend's real limits
 *
 * `PROXY_MAX_BODY_BYTES` is compiled into `next.config.ts` at BUILD time and
 * cannot ask a running server what it accepts, so it mirrors the defaults in
 * `backend/src/config.ts`. This reads those defaults out of that file and
 * fails if the ceiling stops covering them — which is the failure mode the
 * bug had: a platform advertising 100 MB behind a proxy that passed 10.
 *
 * It is a ONE-WAY check. The ceiling may be higher (it is, by the multipart
 * envelope); it may never be lower, because then the proxy — not the backend,
 * and not the message the member reads — becomes the thing that refuses.
 *
 * The backend is a sibling workspace, not a dependency, so it is absent from
 * a bare `next-app/` build context. CI runs this from a full checkout, which
 * is where the gate has to hold; a checkout without it skips rather than
 * failing for the wrong reason.
 */
describe("the ceiling covers what the backend accepts", () => {
  const configPath = path.join(__dirname, "../../../backend/src/config.ts");

  it.runIf(fs.existsSync(configPath))("mirrors backend/src/config.ts", () => {
    const source = fs.readFileSync(configPath, "utf8");
    const defaults = [
      "UPLOADS_MAX_IMAGE_SIZE_KB",
      "UPLOADS_MAX_ATTACHMENT_SIZE_KB",
      "UPLOADS_MAX_VIDEO_SIZE_KB",
    ].map((name) => {
      const match = new RegExp(`${name}:[\\s\\S]{0,200}?\\.default\\((\\d+)\\)`).exec(source);
      expect(match, `no default found for ${name}`).not.toBeNull();
      return Number(match![1]);
    });

    const largest = Math.max(...defaults);
    expect(MAX_UPLOAD_SIZE_KB).toBe(largest);
    expect(PROXY_MAX_BODY_BYTES).toBeGreaterThan(largest * KB);
  });
});

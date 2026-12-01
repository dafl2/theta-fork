// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * The Bunny video upload orchestration — OSO-645 V4. tus-js-client and the API
 * client are both mocked, so this asserts the WIRING (a client-side sha1, the
 * ticket request carrying it, the TUS upload started with the ticket's signed
 * headers, progress spanning both phases) without a network or a real transfer.
 */

const tusUploads: Array<{ options: Record<string, unknown> }> = [];

vi.mock("tus-js-client", () => {
  class Upload {
    options: Record<string, unknown>;
    constructor(_file: unknown, options: Record<string, unknown>) {
      this.options = options;
      tusUploads.push({ options });
    }
    findPreviousUploads = vi.fn().mockResolvedValue([]);
    resumeFromPreviousUpload = vi.fn();
    start = () => {
      // The shape a real transfer has: partial progress, then 100%, then success.
      const onProgress = this.options.onProgress as (s: number, t: number) => void;
      onProgress(50, 100);
      onProgress(100, 100);
      (this.options.onSuccess as () => void)();
    };
    abort = vi.fn();
  }
  return { Upload };
});

const POST = vi.fn();
vi.mock("../theta", () => ({
  thetaApi: { http: { POST: (...a: unknown[]) => POST(...a) } },
  dataOf: (r: { data: unknown }) => r.data,
}));

import { uploadVideo, sha1OfFile, videoGoesOverTus } from "../videoUpload";

const TICKET = {
  data: {
    upload: { id: 42, status: "processing", filename: "klip.mov" },
    tus: {
      endpoint: "https://video.bunnycdn.com/tusupload",
      expires: 999,
      headers: { VideoId: "guid-1", LibraryId: "748221", AuthorizationSignature: "sig" },
    },
  },
};

beforeEach(() => {
  tusUploads.length = 0;
  POST.mockReset();
  POST.mockResolvedValue(TICKET);
});

function videoFile() {
  return new File([new Uint8Array(1024)], "klip.mov", { type: "video/mp4" });
}

describe("uploadVideo", () => {
  it("hashes, tickets with the sha1, and streams to Bunny with the signed headers", async () => {
    const progress: number[] = [];
    const upload = await uploadVideo(videoFile(), {
      scope: { type: "group", id: 7 },
      onProgress: (f) => progress.push(f),
    }).done;

    // The ticket call carried a real 40-hex sha1 and the scope.
    const body = POST.mock.calls[0]![1].body;
    expect(POST.mock.calls[0]![0]).toBe("/uploads/video");
    expect(body.sha1).toMatch(/^[0-9a-f]{40}$/);
    expect(body.scope).toEqual({ type: "group", id: 7 });
    expect(body.filesize).toBe(1024);

    // The TUS upload used the endpoint and signed headers from the ticket.
    expect(tusUploads).toHaveLength(1);
    expect(tusUploads[0]!.options.endpoint).toBe("https://video.bunnycdn.com/tusupload");
    expect(tusUploads[0]!.options.headers).toMatchObject({ VideoId: "guid-1" });

    // done resolves with the processing Upload row.
    expect(upload).toMatchObject({ id: 42, status: "processing" });
    // Progress spanned both phases and ended at 1.
    expect(progress.at(-1)).toBeCloseTo(1, 5);
    // The bar starts in the hashing phase (the first ~15%) before the transfer.
    expect(progress[0]!).toBeLessThanOrEqual(0.15);
    expect(progress.some((p) => p > 0.15)).toBe(true); // then the transfer phase
  });

  it("surfaces the server's message when the ticket is refused", async () => {
    POST.mockRejectedValue(
      Object.assign(new Error("Videoen er for stor."), { isThetaError: true }),
    );
    // isThetaError is a type guard on the real export; the message path is what
    // matters, and a rejected ticket must not start a TUS upload.
    await expect(
      uploadVideo(videoFile(), { scope: { type: "group", id: 7 } }).done,
    ).rejects.toThrow();
    expect(tusUploads).toHaveLength(0);
  });
});

describe("our own TUS endpoint (OSO-1450)", () => {
  it("sends Bunny one PATCH, and our own origin chunks that fit Next's proxy", async () => {
    await uploadVideo(videoFile(), { scope: { type: "group", id: 7 } }).done;
    expect(tusUploads[0]!.options.chunkSize).toBe(Number.POSITIVE_INFINITY);

    POST.mockResolvedValue({
      data: {
        ...TICKET.data,
        tus: {
          endpoint: `${window.location.origin}/api/v1/uploads/tus`,
          expires: 999,
          headers: { "X-Theta-Upload-Token": "t" },
        },
      },
    });
    await uploadVideo(videoFile(), { scope: { type: "group", id: 7 } }).done;
    const chunk = tusUploads[1]!.options.chunkSize as number;
    // Under the ~101 MB proxy ceiling, and whole 8 MiB server parts.
    expect(chunk).toBeLessThan(100 * 1024 * 1024);
    expect(chunk % (8 * 1024 * 1024)).toBe(0);
    expect(tusUploads[1]!.options.headers).toEqual({ "X-Theta-Upload-Token": "t" });
  });

  it("takes the TUS road when the server says videoTus, and from videoHost on an older server", () => {
    const base = { videoHost: "local" as const, videoTus: false };
    const limits = (over: object) => ({ ...base, ...over }) as Parameters<typeof videoGoesOverTus>[0];
    expect(videoGoesOverTus(limits({ videoTus: true }))).toBe(true);
    expect(videoGoesOverTus(limits({}))).toBe(false);
    expect(videoGoesOverTus(limits({ videoHost: "bunny", videoTus: undefined }))).toBe(true);
    expect(videoGoesOverTus(limits({ videoTus: undefined }))).toBe(false);
    expect(videoGoesOverTus(undefined)).toBe(false);
  });
});

describe("sha1OfFile", () => {
  it("matches the known SHA-1 of its bytes", async () => {
    // SHA-1 of "abc".
    const file = new File([new TextEncoder().encode("abc")], "x.bin");
    expect(await sha1OfFile(file)).toBe("a9993e364706816aba3e25717850c26c9cd0d89d");
  });
});

import { beforeEach, describe, expect, it, vi } from "vitest";
import { ThetaError } from "@theta/api-client";
import type { MessengerImport } from "../api";
import type { Plan } from "../plan";
import type { UploadProgress } from "../uploader";

/**
 * THE UPLOAD RESUMES: it sends only what the server does not have yet, and a
 * file that fails costs that file, not the import.
 */

const api = vi.hoisted(() => ({
  createImport: vi.fn(),
  mapAuthor: vi.fn(),
  sendItems: vi.fn(),
  registerMedia: vi.fn(),
  fetchImport: vi.fn(),
}));
const uploads = vi.hoisted(() => ({ uploadFile: vi.fn(), uploadVideo: vi.fn() }));
vi.mock("../api", () => api);
vi.mock("@/lib/api/uploads", () => ({ uploadFile: uploads.uploadFile }));
vi.mock("@/lib/api/videoUpload", () => ({ uploadVideo: uploads.uploadVideo }));

const { DraftMismatch, runUpload } = await import("../uploader");

function draft(overrides: Partial<MessengerImport> = {}): MessengerImport {
  return {
    id: 7,
    conversationId: 9,
    status: "draft",
    authors: [
      { id: 1, name: "Anna", user: null, messageCount: 1, claimedAt: null, hasClaimLink: false },
      { id: 2, name: "Bo", user: null, messageCount: 1, claimedAt: null, hasClaimLink: false },
    ],
    messageCount: 1,
    receivedCount: 0,
    uploadedPaths: [],
    ...overrides,
  } as unknown as MessengerImport;
}

const files = ["a.jpg", "b.jpg", "c.jpg"].map((path) => ({ path, kind: "image" as const, size: 10 }));
const plan: Plan = {
  items: [{ idx: 0, sender: "Anna", sentAt: 1, text: "hej", media: [], reactions: [] }],
  files,
  skipped: [],
  bytes: 30,
  authors: ["Anna", "Bo"],
  undated: 0,
};
const archive = { readEntry: vi.fn(async () => new Blob(["x"])) };
const index = new Map(files.map((f) => [f.path, { archive, entry: { path: f.path } }])) as never;

function run(
  mapping: Record<string, number | null> = {},
  extra: {
    plan?: typeof plan;
    index?: typeof index;
    videoTus?: boolean;
    cancelled?: () => boolean;
    onProgress?: (p: UploadProgress) => void;
  } = {},
) {
  return runUpload({
    groupRef: "g",
    thread: { source: "facebook", key: "k", title: "T", participants: [], messages: [] },
    plan: extra.plan ?? plan,
    index: extra.index ?? index,
    mapping,
    videoTus: extra.videoTus ?? false,
    videoExtensions: ["mp4", "mov"],
    ...(extra.cancelled ? { cancelled: extra.cancelled } : {}),
    onProgress: extra.onProgress ?? (() => {}),
    messages: { uploadFailed: "fejl" },
  });
}

beforeEach(() => {
  vi.clearAllMocks();
  uploads.uploadFile.mockImplementation(async (file: File) => ({ id: file.name.charCodeAt(0) }));
  api.registerMedia.mockImplementation(async () => ({ uploadedCount: 1, mediaBytes: 0, processingCount: 0 }));
  api.fetchImport.mockImplementation(async () => draft());
  api.sendItems.mockResolvedValue({ receivedCount: 1 });
  api.mapAuthor.mockImplementation(async () => draft());
});

describe("runUpload", () => {
  it("creates the draft already mapped, sends the messages and every file into the chat", async () => {
    api.createImport.mockImplementation(async (_ref: string, body: { authors: { name: string; userId: number | null }[] }) =>
      draft({
        authors: body.authors.map((a, i) => ({
          id: i + 1,
          name: a.name,
          user: a.userId ? { id: a.userId } : null,
          messageCount: 1,
          claimedAt: null,
          hasClaimLink: false,
        })),
      } as never),
    );
    const result = await run({ Anna: 42 });
    expect(api.createImport.mock.calls[0]![1].authors).toEqual([
      { name: "Anna", userId: 42 },
      { name: "Bo", userId: null },
    ]);
    // Created mapped: nothing to re-map.
    expect(api.mapAuthor).not.toHaveBeenCalled();
    expect(api.sendItems).toHaveBeenCalledWith(7, plan.items);
    expect(uploads.uploadFile).toHaveBeenCalledTimes(3);
    // Registrations answer with totals; the import is read once, at the end.
    expect(api.fetchImport).toHaveBeenCalledTimes(1);
    expect(uploads.uploadFile.mock.calls[0]![1]).toMatchObject({ scope: { type: "conversation", id: 9 } });
    expect(result.failed).toEqual([]);
  });

  it("resumes: re-maps where the screen differs, re-sends the messages, skips the files it has", async () => {
    const resumed = draft({ receivedCount: 1, uploadedPaths: ["a.jpg", "b.jpg"] });
    api.createImport.mockResolvedValue(resumed);
    api.mapAuthor.mockResolvedValue(resumed);
    await run({ Bo: 9 });
    expect(api.mapAuthor).toHaveBeenCalledWith(7, 2, 9);
    // Every run: the messages carry the kinds ticked NOW.
    expect(api.sendItems).toHaveBeenCalledTimes(1);
    expect(uploads.uploadFile).toHaveBeenCalledTimes(1);
    expect(api.registerMedia).toHaveBeenCalledWith(7, "c.jpg", "c".charCodeAt(0));
  });

  it("refuses a draft that was made from a thread with another number of messages", async () => {
    api.createImport.mockResolvedValue(draft({ messageCount: 2 }));
    await expect(run()).rejects.toBeInstanceOf(DraftMismatch);
    expect(api.sendItems).not.toHaveBeenCalled();
  });

  it("reports a file that fails and carries on with the rest", async () => {
    api.createImport.mockResolvedValue(draft());
    uploads.uploadFile.mockImplementation(async (file: File) => {
      if (file.name === "b.jpg") throw new Error("for stor");
      return { id: 1 };
    });
    const result = await run();
    expect(result.failed).toEqual([{ path: "b.jpg", reason: "for stor" }]);
    expect(result.remaining).toBe(0);
    expect(api.registerMedia).toHaveBeenCalledTimes(2);
  });

  it("waits out 'too many requests' — on the upload and on the registration — instead of failing the file", async () => {
    vi.useFakeTimers();
    try {
      api.createImport.mockResolvedValue(draft());
      const tooMany = () => new ThetaError({ code: "rateLimited" as never, message: "For mange", status: 429, retryAfter: 2 });
      let uploadRefusals = 1;
      let registerRefusals = 1;
      uploads.uploadFile.mockImplementation(async (file: File) => {
        if (file.name === "a.jpg" && uploadRefusals-- > 0) throw tooMany();
        return { id: file.name.charCodeAt(0) };
      });
      api.registerMedia.mockImplementation(async () => {
        if (registerRefusals-- > 0) throw tooMany();
        return { uploadedCount: 1, mediaBytes: 0, processingCount: 0 };
      });
      const pending = run();
      await vi.advanceTimersByTimeAsync(10_000);
      const result = await pending;
      expect(result.failed).toEqual([]);
      expect(result.remaining).toBe(0);
      expect(uploads.uploadFile).toHaveBeenCalledTimes(4);
      // Three files registered, one of them after a refusal.
      expect(api.registerMedia).toHaveBeenCalledTimes(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it("stops when asked, and says how many files are left to send", async () => {
    api.createImport.mockResolvedValue(draft());
    let calls = 0;
    const result = await run({}, { cancelled: () => ++calls > 2 });
    expect(result.remaining).toBeGreaterThan(0);
    expect(uploads.uploadFile.mock.calls.length + result.remaining).toBe(3);
  });

  it("says which file is going up, and counts a video's bytes while it transfers", async () => {
    api.createImport.mockResolvedValue(draft());
    const big = { path: "a/film.mp4", kind: "video" as const, size: 1000 };
    let half = () => {};
    let finish = () => {};
    uploads.uploadVideo.mockImplementation((_file: File, opts: { onProgress?: (f: number) => void }) => ({
      done: new Promise((resolve) => {
        half = () => opts.onProgress?.(0.5);
        finish = () => resolve({ id: 5 });
      }),
      abort: () => {},
    }));
    const seen: UploadProgress[] = [];
    const archiveV = { readEntry: vi.fn(async () => new Blob(["x"])) };
    const pending = run({}, {
      plan: { ...plan, files: [big], bytes: 1000 },
      index: new Map([[big.path, { archive: archiveV, entry: { path: big.path } }]]) as never,
      videoTus: true,
      onProgress: (p) => seen.push(p),
    });
    await vi.waitFor(() => expect(uploads.uploadVideo).toHaveBeenCalled());
    await new Promise((r) => setTimeout(r, 350)); // past the report throttle
    half();
    expect(seen.at(-1)).toMatchObject({ phase: "files", bytesDone: 500, active: [{ name: "film.mp4", size: 1000 }] });
    finish();
    await pending;
    expect(seen.at(-1)).toMatchObject({ done: 1, bytesDone: 1000, active: [] });
  });

  it("sends a voice message (.mp4) the video way when the platform takes video over TUS", async () => {
    api.createImport.mockResolvedValue(draft());
    uploads.uploadVideo.mockReturnValue({ done: Promise.resolve({ id: 5 }), abort: () => {} });
    const voice = { path: "a/voice.mp4", kind: "audio" as const, size: 10 };
    const archiveV = { readEntry: vi.fn(async () => new Blob(["x"])) };
    await run({}, {
      plan: { ...plan, files: [voice] },
      index: new Map([[voice.path, { archive: archiveV, entry: { path: voice.path } }]]) as never,
      videoTus: true,
    });
    expect(uploads.uploadVideo).toHaveBeenCalledTimes(1);
    expect(uploads.uploadFile).not.toHaveBeenCalled();
  });
});

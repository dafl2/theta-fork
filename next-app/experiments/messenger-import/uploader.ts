import { isThetaError, type EntityId } from "@theta/api-client";
import { uploadFile } from "@/lib/api/uploads";
import { uploadVideo } from "@/lib/api/videoUpload";
import { createImport, fetchImport, mapAuthor, registerMedia, sendItems, type MessengerImport } from "./api";
import { extensionOf, type Plan } from "./plan";
import type { EntryIndex } from "./lib/threads";
import type { ImportThread } from "./lib/types";

/**
 * THE UPLOAD, RESUMABLE BY CONSTRUCTION. The draft is found again by the
 * thread's key, and a file whose export path it already records is skipped:
 * close the tab halfway, pick the same zips tomorrow, and it carries on.
 *
 * WHAT THE SCREEN SHOWS IS WHAT IS SENT. A new draft is created with its
 * mapping in one request; a found one is re-mapped where the screen differs.
 * The messages go EVERY run (an idempotent overwrite, by position) so they
 * carry the kinds the screen has ticked now, not the ones of an earlier visit.
 *
 * Files go up THREE AT A TIME through the ordinary upload routes, each read out
 * of its zip only when its turn comes. A BIG one (a video, typically) goes up
 * on its own: a deflated entry is inflated whole in memory before it can be
 * sent, and three of those at once is how a phone-sized tab dies.
 *
 * THE ROUTE IS CHOSEN BY THE FILE, not by what Facebook called it: a voice
 * message is an `.mp4`, and a platform that streams video to Bunny refuses an
 * `.mp4` on the ordinary upload route.
 *
 * A file that fails is reported and skipped; it costs that one message its
 * attachment, not the import. Stopping — or the cap — leaves the rest
 * `remaining`, and sending again picks them up, the failed ones too.
 *
 * "TOO MANY REQUESTS" IS NOT A FAILURE. The API allows a few hundred requests
 * a minute per person, and a thread of small photos asks for two per photo
 * (the upload, then its registration) three at a time: it gets there in
 * seconds. A 429 pauses EVERY worker for the server's Retry-After, then the
 * same request goes again. (Before this, ~950 of 2,374 files of a real thread
 * were reported as failed.)
 */

// Small enough that the bar moves while a long thread goes up.
const ITEM_BATCH = 500;
const PARALLEL = 3;
const BIG = 50 * 1024 * 1024;
/** How many 429s in a row one request sits out before it counts as failed. */
const PATIENCE = 30;

export interface UploadProgress {
  phase: "messages" | "files";
  done: number;
  total: number;
  /** Finished files, plus what the files in flight have sent so far where that is known (a video's transfer). */
  bytesDone: number;
  bytesTotal: number;
  /** The files going up right now — a big one can take minutes, and the screen says which. */
  active?: { name: string; size: number }[];
}

export interface UploadInput {
  groupRef: string;
  thread: ImportThread;
  plan: Plan;
  index: EntryIndex;
  mapping: Record<string, number | null>;
  /** `meta.uploads.videoTus`: a video goes over TUS (`uploadVideo`), not multipart. */
  videoTus: boolean;
  videoExtensions: string[];
  onProgress: (p: UploadProgress) => void;
  onDraft?: (draft: MessengerImport) => void;
  /** Checked between steps; set it to stop after the files in flight. */
  cancelled?: () => boolean;
  messages: { uploadFailed: string };
}

/** The draft was made from a thread that no longer reads the same — it must be discarded. */
export class DraftMismatch extends Error {}

export interface UploadResult {
  draft: MessengerImport;
  failed: { path: string; reason: string }[];
  /** Files neither sent nor failed — stopped, or past the cap. Send again to continue. */
  remaining: number;
}

const basename = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runUpload(input: UploadInput): Promise<UploadResult> {
  const { thread, plan } = input;
  let draft = await createImport(input.groupRef, {
    source: thread.source,
    threadKey: thread.key,
    title: thread.title.slice(0, 500),
    messageCount: plan.items.length,
    authors: plan.authors.map((name) => ({ name, userId: (input.mapping[name] ?? null) as EntityId<"user"> | null })),
  });
  // A draft found again whose count differs (the thread read differently then)
  // can never complete: say so rather than send into it.
  if (draft.messageCount !== plan.items.length) throw new DraftMismatch();

  for (const author of draft.authors) {
    const wanted = input.mapping[author.name] ?? null;
    if ((author.user?.id ?? null) !== wanted) draft = await mapAuthor(draft.id, author.id, wanted);
  }
  input.onDraft?.(draft);

  // Not stoppable halfway: a stop between batches would leave some messages
  // with the kinds ticked now and the rest with an earlier visit's. It is quick.
  for (let i = 0; i < plan.items.length; i += ITEM_BATCH) {
    const { receivedCount } = await sendItems(draft.id, plan.items.slice(i, i + ITEM_BATCH));
    draft = { ...draft, receivedCount };
    input.onProgress({
      phase: "messages",
      done: Math.min(i + ITEM_BATCH, plan.items.length),
      total: plan.items.length,
      bytesDone: 0,
      bytesTotal: plan.bytes,
    });
  }

  const uploaded = new Set(draft.uploadedPaths);
  const queue = plan.files.filter((f) => !uploaded.has(f.path));
  let bytesDone = plan.files.filter((f) => uploaded.has(f.path)).reduce((s, f) => s + f.size, 0);
  let done = plan.files.length - queue.length;
  const failed: UploadResult["failed"] = [];
  // In flight: each file's name, size and the bytes its transfer has reported.
  const flying = new Map<string, { name: string; size: number; sent: number }>();
  let lastReport = 0;
  const report = (force = true) => {
    // A video's transfer reports many times a second; the screen needs a few.
    const now = Date.now();
    if (!force && now - lastReport < 300) return;
    lastReport = now;
    let sending = 0;
    for (const f of flying.values()) sending += f.sent;
    input.onProgress({
      phase: "files",
      done,
      total: plan.files.length,
      bytesDone: bytesDone + sending,
      bytesTotal: plan.bytes,
      active: [...flying.values()].map(({ name, size }) => ({ name, size })),
    });
  };
  report();

  const videos = new Set(input.videoExtensions.map((e) => e.toLowerCase()));
  // One pause for all workers: a 429 to one is the same allowance for all.
  let pausedUntil = 0;
  const patiently = async <T>(request: () => Promise<T>): Promise<T> => {
    for (let refusals = 0; ; refusals++) {
      const wait = pausedUntil - Date.now();
      if (wait > 0) await sleep(wait);
      try {
        return await request();
      } catch (err) {
        if (!(isThetaError(err) && err.status === 429) || refusals >= PATIENCE) throw err;
        pausedUntil = Math.max(pausedUntil, Date.now() + Math.max(1, err.retryAfter ?? 5) * 1000);
      }
    }
  };
  let stop = false;
  let bigInFlight: Promise<void> = Promise.resolve();
  const worker = async () => {
    for (;;) {
      // Asked BEFORE taking a file, so a stop leaves every untaken file in the queue.
      if (stop || input.cancelled?.()) break;
      const file = queue.shift();
      if (!file) break;
      // One big file at a time: wait for the one before, hold the turn until done.
      let release = () => {};
      if (file.size > BIG) {
        const before = bigInFlight;
        bigInFlight = new Promise((resolve) => (release = resolve));
        await before;
        // The wait can be long: a stop meanwhile leaves this one for next time.
        if (stop || input.cancelled?.()) {
          queue.unshift(file);
          release();
          break;
        }
      }
      const flight = { name: basename(file.path), size: file.size, sent: 0 };
      flying.set(file.path, flight);
      report();
      try {
        const located = input.index.get(file.path);
        if (!located) throw new Error(input.messages.uploadFailed);
        const blob = await located.archive.readEntry(located.entry);
        const body = new File([blob], basename(file.path));
        const scope = { type: "conversation" as const, id: draft.conversationId };
        const onProgress = (fraction: number) => {
          flight.sent = Math.min(file.size, Math.round(fraction * file.size));
          report(false);
        };
        const upload = await patiently(() =>
          input.videoTus && videos.has(extensionOf(file.path))
            ? uploadVideo(body, { scope, onProgress, fallbackMessage: input.messages.uploadFailed }).done
            : uploadFile(body, { scope, fallbackMessage: input.messages.uploadFailed }),
        );
        await patiently(() => registerMedia(draft.id, file.path, upload.id));
      } catch (err) {
        if (isThetaError(err) && err.status === 413) {
          // Past the cap nothing more will fit: stop, and leave this one with the rest.
          flying.delete(file.path);
          stop = true;
          queue.unshift(file);
          release();
          break;
        }
        failed.push({ path: file.path, reason: err instanceof Error ? err.message : input.messages.uploadFailed });
      }
      release();
      flying.delete(file.path);
      done += 1;
      bytesDone += file.size;
      report();
    }
  };
  await Promise.all(Array.from({ length: PARALLEL }, worker));
  // A registration answers with totals only: the import itself, read once.
  const latest = await patiently(() => fetchImport(input.groupRef)).catch(() => null);
  return { draft: latest?.id === draft.id ? latest : draft, failed, remaining: queue.length };
}

import { sha1 } from "@noble/hashes/legacy.js";
import { File, FileMode, Paths, UploadTask, UploadType } from "expo-file-system";

/**
 * VIDEO UPLOAD, NATIVE (OSO-645 V4, as the web's next-app/lib/api/videoUpload.ts).
 *
 * `POST /uploads/video` hands back the `Upload` row (already `processing`) and
 * signed tus credentials, and the bytes go to the ticket's endpoint: Bunny
 * Stream, or the server's own TUS endpoint (OSO-1450). The message then waits,
 * unpublished, until the video is ready (OSO-490/564).
 *
 * Nothing here holds the whole file in memory — a phone video is easily a
 * gigabyte: the SHA-1 is read from disk in chunks, and the tus PATCH streams
 * the file natively (expo-file-system's upload task).
 */

export type TusTicket = { endpoint: string; expires: number; headers: Record<string, string> };

const CHUNK = 4 * 1024 * 1024;

/**
 * The server's idempotency fingerprint for the ticket: the file's SHA-1, hex.
 *
 * `sampled` hashes only the size, the first and the last chunk (OSO-1473). Our
 * own server (`videoHost: "local"`) never checks the declared hash against the
 * bytes and keeps a random key until the transcode job writes the real one
 * (backend/src/modules/uploads/tus.ts), so the hash only has to tell two files
 * apart for the idempotency fingerprint. Hashing a whole clip in JS took
 * minutes on a phone. Bunny stores the declared hash on the row: whole file.
 */
export async function sha1OfFile(uri: string, onProgress?: (fraction: number) => void, signal?: AbortSignal, sampled = false): Promise<string> {
  const file = new File(uri);
  const handle = file.open();
  try {
    const size = handle.size ?? file.size ?? 0;
    const hash = sha1.create();
    if (sampled && size > 2 * CHUNK) {
      hash.update(new TextEncoder().encode(`${size}\n`));
      hash.update(handle.readBytes(CHUNK));
      handle.offset = size - CHUNK;
      hash.update(handle.readBytes(CHUNK));
      onProgress?.(1);
      return Array.from(hash.digest(), (b) => b.toString(16).padStart(2, "0")).join("");
    }
    let read = 0;
    for (;;) {
      if (signal?.aborted) throw new Error("afbrudt");
      const bytes = handle.readBytes(CHUNK);
      if (bytes.length === 0) break;
      hash.update(bytes);
      read += bytes.length;
      onProgress?.(size ? Math.min(1, read / size) : 0);
      // Let a frame through between chunks: hashing is synchronous.
      await new Promise((r) => setTimeout(r, 0));
    }
    return Array.from(hash.digest(), (b) => b.toString(16).padStart(2, "0")).join("");
  } finally {
    handle.close();
  }
}

export function fileSize(uri: string): number {
  return new File(uri).size ?? 0;
}

/** A temporary copy (the SDR one, OSO-1157) goes once it is uploaded or abandoned. */
export function deleteQuietly(uri: string): void {
  try {
    new File(uri).delete();
  } catch {
    // Already gone, or the OS clears its temporary directory itself.
  }
}

const b64 = (s: string) => btoa(unescape(encodeURIComponent(s)));

/** A failure a retry cannot fix: a refused create, a bad or expired signature. */
class Permanent extends Error {}

/** 4xx is the request's fault and stays that way, except the few that mean "try again". */
const retryable = (status: number) => status === 0 || status >= 500 || status === 408 || status === 409 || status === 429;

/** A header off an upload task's answer; the platforms disagree on case. */
function header(headers: Record<string, string> | undefined, name: string): string | undefined {
  const hit = Object.keys(headers ?? {}).find((k) => k.toLowerCase() === name);
  return hit ? headers![hit] : undefined;
}

/** How many bytes the server holds (HEAD), or null when it cannot say and a fresh create is due. */
async function serverOffset(url: string, ticket: TusTicket, signal?: AbortSignal): Promise<number | null> {
  const res = await fetch(url, { method: "HEAD", headers: { ...ticket.headers, "Tus-Resumable": "1.0.0" }, signal });
  if (!retryable(res.status) && (res.status < 200 || res.status >= 300)) return null;
  if (res.status < 200 || res.status >= 300) throw new Error(`tus head ${res.status}`);
  const offset = Number(res.headers.get("upload-offset"));
  return Number.isSafeInteger(offset) && offset >= 0 ? offset : null;
}

/**
 * The file from `from` on, as a file of its own: expo-file-system uploads a
 * whole file and nothing less (its `slice()` reads everything into memory).
 * Copied in chunks with a frame between them, like the hash.
 */
async function remainderOf(uri: string, from: number): Promise<File> {
  const out = new File(Paths.cache, `theta-tus-${Date.now()}.part`);
  out.create({ overwrite: true });
  const src = new File(uri).open(FileMode.ReadOnly);
  const dst = out.open(FileMode.WriteOnly);
  try {
    src.offset = from;
    for (;;) {
      const bytes = src.readBytes(CHUNK);
      if (bytes.length === 0) break;
      dst.writeBytes(bytes);
      await new Promise((r) => setTimeout(r, 0));
    }
  } finally {
    src.close();
    dst.close();
  }
  return out;
}

/**
 * tus 1.0: create the upload (POST, which answers with where it lives), then
 * send the whole file in one PATCH from disk.
 *
 * A dropped connection or a server hiccup RESUMES (OSO-1450): HEAD asks how
 * much arrived and only the rest is sent. A server that cannot say (the
 * upload expired, or it is not one to resume) gets a fresh create, which is
 * all this did before. It gives up after `attempts` failures in a row that
 * moved nothing; a failure after progress — a proxy that cuts a long PATCH at
 * a minute, a train through a tunnel — starts the count again. A refusal, or
 * a ticket past its expiry, fails at once.
 */
export async function tusUpload(
  uri: string,
  { filename, type, size }: { filename: string; type: string; size: number },
  ticket: TusTicket,
  opts: { onProgress?: (fraction: number) => void; signal?: AbortSignal; attempts?: number } = {},
): Promise<void> {
  const attempts = opts.attempts ?? 3;
  // A restart begins the transfer again; the bar holds rather than jump back.
  let shown = 0;
  const progress = (f: number) => {
    shown = Math.max(shown, f);
    opts.onProgress?.(shown);
  };
  let url: string | null = null;
  let confirmed = 0;
  let misses = 0;
  let lastError: unknown = null;
  while (misses < attempts) {
    if (opts.signal?.aborted) throw new Error("afbrudt");
    if (Date.now() / 1000 >= ticket.expires - 5) throw new Permanent("tus ticket expired");
    try {
      let offset = url ? await serverOffset(url, ticket, opts.signal) : null;
      if (offset == null || url == null) {
        const created = await fetch(ticket.endpoint, {
          method: "POST",
          headers: {
            ...ticket.headers,
            "Tus-Resumable": "1.0.0",
            "Upload-Length": String(size),
            "Upload-Metadata": `filetype ${b64(type)},title ${b64(filename)}`,
          },
          signal: opts.signal,
        });
        const location = created.headers.get("location");
        if (created.status !== 201 || !location) {
          if (!retryable(created.status)) throw new Permanent(`tus create ${created.status}`);
          throw new Error(`tus create ${created.status}`);
        }
        url = new URL(location, ticket.endpoint).toString();
        offset = 0;
      }
      if (offset > confirmed) {
        confirmed = offset;
        misses = 0;
      }
      if (offset >= size) return;

      const from = offset;
      const body = from === 0 ? new File(uri) : await remainderOf(uri, from);
      try {
        const task = new UploadTask(body, url, {
          httpMethod: "PATCH",
          uploadType: UploadType.BINARY_CONTENT,
          headers: {
            ...ticket.headers,
            "Tus-Resumable": "1.0.0",
            "Upload-Offset": String(from),
            "Content-Type": "application/offset+octet-stream",
          },
          onProgress: ({ bytesSent }) => progress(size ? (from + bytesSent) / size : 0),
          signal: opts.signal,
        });
        const res = await task.uploadAsync();
        if (res && res.status >= 200 && res.status < 300) {
          // All of it, unless the server says otherwise; then the loop sends the rest.
          const reached = Number(header(res.headers, "upload-offset") ?? size);
          if (!(reached < size)) return;
          if (reached <= from) throw new Error("tus patch moved nothing");
          continue;
        }
        if (res && !retryable(res.status)) throw new Permanent(`tus patch ${res.status}`);
        throw new Error(`tus patch ${res?.status}`);
      } finally {
        if (from > 0) deleteQuietly(body.uri);
      }
    } catch (e) {
      lastError = e;
      if (opts.signal?.aborted || e instanceof Permanent) throw e;
      misses += 1;
      await new Promise((r) => setTimeout(r, 1000 * misses));
    }
  }
  throw lastError ?? new Error("tus");
}

import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

/**
 * WebM/Ogg -> WAV 16 kHz mono, via ffmpeg. A port of
 * `discourse-plugin/lib/theta/audio_transcoder.rb`.
 *
 * Why this step exists at all: the old transcriber (stenograf) answered a
 * WebM upload with HTTP 400 and only decoded WAV, and a browser voice-memo is
 * WebM or Ogg depending on the browser. syv.ai has not been proven on WebM,
 * so the bytes are still transcoded here before they are POSTed, and this module is the only reason the transcribe
 * route can fail for a reason that has nothing to do with the transcriber.
 *
 * FFMPEG IS NOT GUARANTEED TO BE HERE. The Discourse image installed it
 * (discourse-image/Containerfile:33); this service runs on the host, and on a
 * host without ffmpeg every transcribe answers 502 with the message below.
 * That is the honest outcome — the alternative is POSTing audio the transcriber
 * may reject anyway, and reporting the wrong culprit.
 */

export class AudioTranscodeError extends Error {}

/** ffmpeg on a short memo is fast; this only bounds a pathological input. */
const TIMEOUT_MS = 120_000;

/**
 * 16 kHz mono WAV bytes for the given source audio.
 *
 * DISPATCHES THROUGH THE OVERRIDE at the bottom of this file, exactly as
 * `currentLinearClient()` and `currentTranscriptionClient()` do for their
 * upstreams. `POST /admin/feedbacks/{id}/transcribe` has THREE ways to fail
 * and answers a different problem code for each; without a seam here, the
 * ffmpeg arm and the transcriber arm cannot be told apart in a test, because
 * on a host with no ffmpeg every request dies at this step and on a host with
 * ffmpeg nothing reaches the transcriber unless the fixture is real audio.
 * Both of those are true of CI, at different times, which is the worst kind of
 * test.
 */
export function toWav(data: Buffer): Promise<Buffer> {
  return (override ?? FFMPEG).toWav(data);
}

/** What `toWav` delegates to. One method, so a test stub is one function. */
export interface AudioTranscoder {
  toWav(data: Buffer): Promise<Buffer>;
}

/** The real thing: ffmpeg on the host. */
export const FFMPEG: AudioTranscoder = { toWav: ffmpegToWav };

let override: AudioTranscoder | null = null;

/**
 * Install a stub. TESTS ONLY — nothing in `src/` calls this, and `null` puts
 * ffmpeg back. The seam is process-global, so a suite that installs one must
 * clear it or every later transcribe in the same fork uses it.
 */
export function setAudioTranscoder(transcoder: AudioTranscoder | null): void {
  override = transcoder;
}

async function ffmpegToWav(data: Buffer): Promise<Buffer> {
  if (data.byteLength === 0) throw new AudioTranscodeError("empty audio");

  const dir = await mkdtemp(join(tmpdir(), "theta-audio-"));
  const input = join(dir, "in");
  const output = join(dir, "out.wav");

  try {
    await writeFile(input, data);

    await new Promise<void>((resolve, reject) => {
      execFile(
        "ffmpeg",
        // -y: overwrite. -ar 16000 -ac 1: what speech models are trained on.
        ["-loglevel", "error", "-y", "-i", input, "-ar", "16000", "-ac", "1", "-f", "wav", output],
        { timeout: TIMEOUT_MS, maxBuffer: 1024 * 1024 },
        (err, _stdout, stderr) => {
          if (!err) return resolve();
          // ENOENT here means the binary is missing, not the file — worth
          // saying plainly, because it is the difference between "install
          // ffmpeg" and "this audio is broken".
          if ((err as NodeJS.ErrnoException).code === "ENOENT") {
            return reject(
              new AudioTranscodeError(
                "ffmpeg not available: install it, or transcription cannot run",
              ),
            );
          }
          reject(
            new AudioTranscodeError(
              `ffmpeg failed: ${String(stderr).trim() || err.message}`,
            ),
          );
        },
      );
    });

    const wav = await readFile(output);
    if (wav.byteLength === 0) {
      throw new AudioTranscodeError("ffmpeg produced no output");
    }
    return wav;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

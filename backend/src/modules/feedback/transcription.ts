import { config } from "../../config.ts";

/**
 * syv.ai's hosted Danish speech-to-text, for feedback voice-memos. Replaced
 * the in-cluster Whisper service ("stenograf").
 *
 * POST the audio as multipart to the OpenAI-compatible
 * `{base}/audio/transcriptions` and read `text` back. The `vocab` field is
 * the reason for the move as much as the hosting: it is a comma-separated
 * list of names the model corrects towards, and without it the model does
 * not know the word "Theta".
 *
 * The wait is long on purpose: transcribing a minute of speech is not a
 * sub-second operation and 300s is what the plugin allowed. It is the reason
 * this runs from a route the admin explicitly clicked rather than from the
 * upload path.
 */

const TIMEOUT_MS = 300_000;

export class TranscriptionError extends Error {}

export interface TranscriptionClient {
  readonly configured: boolean;
  /** The transcript, trimmed. May be empty when no speech was found. */
  transcribe(data: Buffer): Promise<string>;
}

const UNCONFIGURED: TranscriptionClient = {
  configured: false,
  transcribe() {
    return Promise.reject(
      new TranscriptionError("Transskribering er ikke konfigureret"),
    );
  },
};

/**
 * `{ text: " Hej med dig. " }` -> `"Hej med dig."`.
 *
 * Anything without a string `text` is an empty transcript rather than a
 * throw: the route's 502 arms are for the transport, not for the parser.
 */
export function parseTranscript(body: unknown): string {
  const text = (body as { text?: unknown })?.text;
  return typeof text === "string" ? text.trim() : "";
}

export function transcriptionClient(): TranscriptionClient {
  const settings = config().transcription;
  if (!settings) return UNCONFIGURED;

  return {
    configured: true,
    async transcribe(data) {
      const form = new FormData();
      // The bytes are WAV by now (see audio.ts); the name only gives the
      // service a format hint.
      form.append("file", new Blob([new Uint8Array(data)], { type: "audio/wav" }), "memo.wav");
      form.append("model", settings.model);
      form.append("language", "da");
      form.append("response_format", "json");
      if (settings.vocab) form.append("vocab", settings.vocab);

      let response: Response;
      try {
        response = await fetch(`${settings.baseUrl}/audio/transcriptions`, {
          method: "POST",
          headers: { authorization: `Bearer ${settings.apiKey}` },
          body: form,
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
      } catch (err) {
        throw new TranscriptionError(
          err instanceof Error ? err.message : String(err),
        );
      }

      // 401 is a bad key and 429 an empty credit balance — both are ours to
      // fix, and both are "the service refused" to the admin who clicked.
      // The body says which: keep a bounded slice of it for the log.
      if (!response.ok) {
        const detail = (await response.text().catch(() => "")).slice(0, 300);
        throw new TranscriptionError(
          `Transcription service returned ${response.status}${detail ? `: ${detail}` : ""}`,
        );
      }

      try {
        return parseTranscript(await response.json());
      } catch (err) {
        throw new TranscriptionError(
          `Invalid transcription response: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    },
  };
}

/* ------------------------------------------------------------------ tests */

let override: TranscriptionClient | null = null;

/** Install a stub. Tests only. */
export function setTranscriptionClient(
  client: TranscriptionClient | null,
): void {
  override = client;
}

export function currentTranscriptionClient(): TranscriptionClient {
  return override ?? transcriptionClient();
}

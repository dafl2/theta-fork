import { config } from "../../config.ts";
import { readStoredFile } from "./attachments.ts";
import { toWav } from "./audio.ts";
import {
  buildIssueDescription,
  issueTitle,
  type FeedbackIssueSource,
} from "./issue.ts";
import { currentLinearClient } from "./linear.ts";
import { currentTranscriptionClient } from "./transcription.ts";

/**
 * FEEDBACK THAT SKIPS THE INBOX
 *
 * The people who triage `/admin/feedback` are the people for whom the inbox is
 * pure overhead: their own feedback would be read by themselves and copied
 * into Linear by hand. For the ids in `THETA_FEEDBACK_DIRECT_TO_LINEAR_USER_IDS`
 * `POST /feedback` writes NO `feedbacks` row and files the Linear issue
 * itself — the same title and body `POST /admin/feedbacks/{id}/linear-issue`
 * builds, transcript included.
 *
 * AFTER THE 201, NOT BEFORE IT. Transcription may take minutes (the client
 * allows 300 s) and every attachment is a 30 s upload to Linear; the widget
 * must not spin for that. The work runs in this process once the response is
 * owed, so a restart in the middle loses it — accepted, for two internal
 * submitters, over a queue and a worker handler.
 *
 * NOTHING IS LOST WHEN LINEAR IS. If the issue cannot be created, the row the
 * normal path would have written is written after all, and the submission
 * lands in the inbox as if this file did not exist. Transcription failing is
 * NOT such a failure: the issue goes out with the audio and no transcript, as
 * an admin who skipped "Transskribér" would have sent it.
 */

/** See the guard in the transcribe handler. 25 MB of speech is over an hour. */
export const TRANSCRIBE_MAX_SOURCE_BYTES = 25 * 1024 * 1024;

interface Logger {
  error(obj: Record<string, unknown>, msg: string): void;
  info(obj: Record<string, unknown>, msg: string): void;
}

/** Whether this submitter's feedback goes to Linear rather than the inbox. */
export function goesDirectToLinear(userId: number): boolean {
  if (!currentLinearClient().configured) return false;
  return config()
    .THETA_FEEDBACK_DIRECT_TO_LINEAR_USER_IDS.split(",")
    .map((id) => id.trim())
    .includes(String(userId));
}

/** The transcript, or null when there is none to be had. Never throws. */
async function transcribe(
  voice: FeedbackIssueSource["voice"],
  log: Logger,
): Promise<string | null> {
  const client = currentTranscriptionClient();
  if (!voice || !client.configured) return null;
  try {
    const file = await readStoredFile(voice);
    if (!file || file.data.byteLength > TRANSCRIBE_MAX_SOURCE_BYTES) return null;
    return (await client.transcribe(await toWav(file.data))) || null;
  } catch (err) {
    log.error(
      { err: err instanceof Error ? err.message : String(err) },
      "direct feedback: transcription failed, filing without a transcript",
    );
    return null;
  }
}

/** Transcribe, then create the issue. Throws when Linear does. */
async function file(source: FeedbackIssueSource, log: Logger): Promise<void> {
  const client = currentLinearClient(log);
  const transcript = await transcribe(source.voice, log);
  const filed = { ...source, transcript };
  const issue = await client.createIssue({
    title: issueTitle(filed),
    description: await buildIssueDescription(filed, client),
  });
  log.info(
    { identifier: issue.identifier, userId: source.authorId },
    "direct feedback filed in Linear",
  );
}

const pending = new Set<Promise<void>>();

/**
 * Start filing `source` in Linear, calling `fallback` (which writes the
 * ordinary row) if that fails. Returns at once; never rejects.
 */
export function fileDirectlyInLinear(
  source: FeedbackIssueSource,
  fallback: () => Promise<unknown>,
  log: Logger,
): void {
  const run = (async () => {
    try {
      await file(source, log);
    } catch (err) {
      log.error(
        { err: err instanceof Error ? err.message : String(err), userId: source.authorId },
        "direct feedback: Linear issue failed, writing it to the inbox instead",
      );
      try {
        await fallback();
      } catch (lost) {
        log.error(
          {
            err: lost instanceof Error ? lost.message : String(lost),
            userId: source.authorId,
            message: source.message,
          },
          "direct feedback LOST: neither Linear nor the inbox took it",
        );
      }
    }
  })();
  pending.add(run);
  void run.finally(() => pending.delete(run));
}

/** Wait for every filing started so far. Tests only. */
export async function settleDirectFilings(): Promise<void> {
  while (pending.size > 0) await Promise.all([...pending]);
}

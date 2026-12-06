import { sql } from "drizzle-orm";
import type { DataContext } from "./context.ts";

/**
 * THE OPERATOR'S MORNING MAIL (drizzle/0181): what it reads, and the stamp
 * that keeps it from reading the same row twice. For the job only, under
 * `withSystemData()`: `feedbacks` is RLS-guarded and the job has no viewer.
 *
 * TAKE, NOT LIST. Each function stamps `operator_alerted_at` on every row that
 * has none and returns the ones worth mailing, in the caller's transaction.
 * The job queues the mail in that same transaction (`sendEmailInTx`), so the
 * stamp and the mail commit together or not at all, and a second run at the
 * same moment blocks on the row locks and then finds nothing left.
 */

export interface PendingFeedback {
  name: string | null;
  email: string | null;
  message: string | null;
  hasVoice: boolean;
  imageCount: number;
}

/**
 * Feedback since the last morning mail. Stamped and left out: a staff
 * submission (staff testing the widget is not news to the operator) and one
 * that is no longer open (somebody already triaged it). A deleted account's
 * feedback stays in, unnamed.
 */
export async function takePendingFeedbackForJob(ctx: DataContext): Promise<PendingFeedback[]> {
  const rows = (await ctx.tx.execute(sql`
    WITH taken AS (
      UPDATE feedbacks SET operator_alerted_at = now()
       WHERE operator_alerted_at IS NULL
      RETURNING id, user_id, message, voice_upload_id, status, created_at
    )
    SELECT u.name, u.email, t.message,
           t.voice_upload_id IS NOT NULL AS has_voice,
           (SELECT count(*)::int FROM feedback_uploads fu WHERE fu.feedback_id = t.id) AS image_count
      FROM taken t
      LEFT JOIN users u ON u.id = t.user_id
     WHERE t.status = 'open'
       AND NOT coalesce(u.admin OR u.moderator, false)
     ORDER BY t.created_at, t.id`)) as unknown as {
    name: string | null;
    email: string | null;
    message: string | null;
    has_voice: boolean;
    image_count: number;
  }[];
  return [...rows].map((r) => ({
    name: r.name,
    email: r.email,
    message: r.message,
    hasVoice: r.has_voice,
    imageCount: Number(r.image_count),
  }));
}

export interface PendingVerificationRequest {
  userId: number;
  name: string | null;
  email: string;
  reason: string;
}

/** Requests for the verification meeting since the last morning mail; a closed one is stamped and left out. */
export async function takePendingVerificationRequestsForJob(
  ctx: DataContext,
): Promise<PendingVerificationRequest[]> {
  const rows = (await ctx.tx.execute(sql`
    WITH taken AS (
      UPDATE verification_requests SET operator_alerted_at = now()
       WHERE operator_alerted_at IS NULL
      RETURNING id, user_id, reason, closed_at, created_at
    )
    SELECT u.id AS user_id, u.name, u.email, t.reason
      FROM taken t
      JOIN users u ON u.id = t.user_id
     WHERE t.closed_at IS NULL
     ORDER BY t.created_at, t.id`)) as unknown as {
    user_id: string | number;
    name: string | null;
    email: string;
    reason: string;
  }[];
  return [...rows].map((r) => ({ userId: Number(r.user_id), name: r.name, email: r.email, reason: r.reason }));
}

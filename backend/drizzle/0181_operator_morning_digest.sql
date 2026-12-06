-- ===========================================================================
-- THE OPERATOR'S MORNING MAIL (2026-12-06)
-- ===========================================================================
--
-- Feedback and requests for the verification meeting used to mail the
-- operator (THETA_FEEDBACK_NOTIFY_TO) one message each, the moment they were
-- sent. Now `theta.operator-digest` sends one mail every weekday at 08:30
-- (THETA_LOCAL_TIME_ZONE) with everything since the last one.
--
-- `operator_alerted_at` is what "since the last one" means: NULL until a
-- morning mail has covered the row. A row that is left out of the mail (staff
-- feedback, feedback already closed, a request already closed) is stamped
-- too, so it is never considered again.
--
-- EVERY EXISTING ROW IS STAMPED: each was mailed on its own when it arrived.
-- A row the previous build writes during the rolling deploy is not, and the
-- next morning mail repeats it; one repeat, once.

ALTER TABLE "feedbacks" ADD COLUMN "operator_alerted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "verification_requests" ADD COLUMN "operator_alerted_at" timestamp with time zone;--> statement-breakpoint
UPDATE "feedbacks" SET "operator_alerted_at" = now();--> statement-breakpoint
UPDATE "verification_requests" SET "operator_alerted_at" = now();

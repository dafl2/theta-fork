-- ---------------------------------------------------------------------------
-- A ROW BECOMES VISIBLE WHEN ITS VIDEO IS READY — OSO-490 (reverses D1)
-- ---------------------------------------------------------------------------
--
-- `theta-internal/port/media-pipeline.md` §3.4 decision D1 was "the composer waits": the
-- client blocked Post/Send until every upload reported `ready`, so a row never
-- existed with an unfinished attachment. That was reversed by the product
-- owner on 2026-08-26. A member may now press Slå op / Send as soon as the
-- upload is ACCEPTED, the transcode runs in the worker whether or not they
-- close the window, and the row is published when the media lands.
--
-- `published_at` is what "published" means:
--
--   NULL      the row exists and is AUTHOR-ONLY. At least one attachment is
--             still `processing`, or has `failed`. The author sees it muted;
--             nobody else sees it at all.
--   non-NULL  the moment it became visible to other people — which is ALSO
--             what `created_at` and `bumped_at` are rewritten to on publish,
--             so "newest", "new since last seen", digests and push all agree
--             that the post is from the moment it appeared rather than the
--             moment it was typed.
--
-- NOT A SECURITY BOUNDARY, A RENDERING ONE. RLS is unchanged by this
-- migration: who MAY read the row is still decided by the group policies, and
-- `published_at` is threaded through the read predicates in src/data alongside
-- `groupVisible`. It is orthogonal to `hidden_at` in both directions — a post
-- held for moderation is published (nothing is transcoding) and merely hidden;
-- a post waiting on a video is unpublished and not hidden.
--
-- NULLABLE, NOT `NOT NULL DEFAULT now()`. The default would make "pending" the
-- state that has to be written rather than the state that is absent, and the
-- invariant this column exists to state is about NULL:
--
--     published_at IS NULL  <=>  at least one attachment's upload is
--                                `processing` or `failed`
--
-- BACKFILLED FROM `created_at`, not from `now()`: every row that exists today
-- was visible the moment it was written, and stamping `now()` would move all
-- of history to the deploy minute — which is precisely the ordering the rest
-- of this feature reads for "newest".
--
-- NO INDEX YET, deliberately. The predicate is always an AND beside a
-- group/conversation filter that is already indexed, and it selects nearly
-- every row (only rows with an in-flight video are NULL). An index on a column
-- that is non-NULL for ~100% of the table earns nothing; add one if the read
-- plans ever say otherwise.
--
-- The wire is untouched here. `publishedAt` and `Attachment.status` reach
-- /api/v1 in a later slice of OSO-490, so `openapi.json` does not move and the
-- contract gates staying green is the check that this is only a column.
ALTER TABLE "posts" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "messages" ADD COLUMN "published_at" timestamp with time zone;--> statement-breakpoint
UPDATE "posts" SET "published_at" = "created_at";--> statement-breakpoint
UPDATE "messages" SET "published_at" = "created_at";--> statement-breakpoint
COMMENT ON COLUMN "posts"."published_at" IS 'When the row became visible to people other than its author. NULL = at least one attachment is still processing or has failed; the author sees it muted and nobody else sees it. Rewritten together with created_at/bumped_at at publish time. Not a security boundary — RLS decides who MAY read; this decides whether it is rendered yet. See OSO-490 and drizzle/0033.';--> statement-breakpoint
COMMENT ON COLUMN "messages"."published_at" IS 'When the message became visible to the other participants. NULL = at least one attachment is still processing or has failed; the author sees it muted. Not a security boundary. See OSO-490 and drizzle/0033.';

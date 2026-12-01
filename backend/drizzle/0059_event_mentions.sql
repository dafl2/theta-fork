-- ===========================================================================
-- WHO AN EVENT'S DESCRIPTION MENTIONS — OSO-728
-- ===========================================================================
--
-- The pair to `post_mentions` for `events.description`, which is not a post
-- and so had nowhere to record a mention. The rows are written by the same
-- parse that renders `description_html`, and they are what the notification
-- reads — one answer, in a table, for the link and for the bell.
--
-- ADDITIVE ONLY: the previous build neither reads nor writes the table, so it
-- is safe for a rolling deploy.

CREATE TABLE "event_mentions" (
	"event_id" bigint NOT NULL,
	"user_id" bigint NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "event_mentions" ADD CONSTRAINT "event_mentions_event_id_events_id_fk" FOREIGN KEY ("event_id") REFERENCES "public"."events"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "event_mentions" ADD CONSTRAINT "event_mentions_user_id_users_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."users"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "event_mentions_event_id_user_id_key" ON "event_mentions" USING btree ("event_id","user_id");--> statement-breakpoint
CREATE INDEX "event_mentions_user_id_idx" ON "event_mentions" USING btree ("user_id","created_at" DESC NULLS LAST);
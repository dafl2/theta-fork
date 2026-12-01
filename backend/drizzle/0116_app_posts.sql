-- ===========================================================================
-- THE APP API'S IDEMPOTENCY KEY: WHICH POST AN APP'S `externalId` MADE
-- ===========================================================================
--
-- `POST /api/v1/app/posts` (contracts §4) is idempotent on `externalId`: the
-- app's outbox retries until it hears back, and the same key must answer with
-- the post the first attempt made rather than write a second one. A post WITH
-- a card was already findable through `app_cards (app_id, external_id)`; a
-- post without one had nowhere to keep the key. This table is that place, for
-- every App API post that names a key (the card's own `externalId` when the
-- request has no top-level one).
--
-- NO RLS, on purpose, like `processed_events`: it is read before the post is
-- (to find it), by the App API only, as the app — and the key must still be
-- found when the post has since been hidden or deleted, which the post's own
-- policy would not show. It holds ids, never content.
CREATE TABLE IF NOT EXISTS app_posts (
  app_id      bigint NOT NULL,
  external_id text NOT NULL,
  post_id     bigint NOT NULL,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT app_posts_pkey PRIMARY KEY (app_id, external_id),
  CONSTRAINT app_posts_app_id_fkey FOREIGN KEY (app_id)
    REFERENCES connected_apps(id) ON DELETE CASCADE,
  CONSTRAINT app_posts_post_id_fkey FOREIGN KEY (post_id)
    REFERENCES posts(id) ON DELETE CASCADE
);--> statement-breakpoint
CREATE INDEX IF NOT EXISTS app_posts_post_id_idx ON app_posts (post_id);

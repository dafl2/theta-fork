-- Synthetic feed corpus for the S1 benchmark. Runs against a THROWAWAY
-- database only (see bench.ts, which asserts the name). Parameterised by
-- :n_posts, :n_groups, :n_users.

\set ON_ERROR_STOP on

ALTER TABLE posts DISABLE TRIGGER posts_enforce_container_trg;

-- ---------------------------------------------------------------- users
INSERT INTO users (id, name, email, active)
SELECT g, 'User ' || g, 'u' || g || '@example.test', true
  FROM generate_series(1, :n_users) g;

-- --------------------------------------------------------------- groups
-- Half public, half private, so the RLS predicate on posts actually has to
-- evaluate app_can_see_group_content() rather than short-circuit.
INSERT INTO groups (id, name, slug, privacy_level)
SELECT g, 'Group ' || g, 'group-' || g,
       (CASE WHEN g % 2 = 0 THEN 'public_group' ELSE 'private_group' END)::privacy_level
  FROM generate_series(1, :n_groups) g;

-- ---------------------------------------------------------- memberships
-- TWO viewers, both active members of groups 1..12. The cost of a feed page
-- is set by the viewer's OWN activity, not by the corpus, so one number is
-- not a description of the endpoint:
--   user 1 — HEAVY:  200 posts, 500 reactions
--   user 2 — LIGHT:  200 posts,  50 reactions
INSERT INTO memberships (user_id, group_id, status, joined_at)
SELECT v, g, 'active', now() - interval '2 years'
  FROM generate_series(1, 2) v, generate_series(1, 12) g;

-- Everybody else joins ~12 pseudo-random groups, so memberships is a real
-- table and not a 12-row lookup.
INSERT INTO memberships (user_id, group_id, status, joined_at)
SELECT u, gr, 'active', now() - interval '1 year'
  FROM generate_series(3, :n_users) u
  CROSS JOIN LATERAL (
    SELECT DISTINCT 1 + ((u::bigint * 7919 + s::bigint * 104729) % :n_groups) AS gr
      FROM generate_series(1, 12) s
  ) q;

-- ---------------------------------------------------------------- posts
-- 1/3 roots, 2/3 comments. created_at spread over three years; bumped_at is
-- created_at plus a bounded random bump, which is what makes the two sort
-- keys genuinely different.
INSERT INTO posts (id, container_type, container_id, group_id, parent_id,
                   author_id, body_raw, body_html, bumped_at, reply_count,
                   created_at, updated_at)
SELECT
  p,
  'group',
  1 + ((p::bigint * 2654435761) % :n_groups),
  1 + ((p::bigint * 2654435761) % :n_groups),
  NULL,
  3 + ((p::bigint * 40503) % (:n_users - 2)),
  'body ' || p,
  '<p>body ' || p || '</p>',
  t.ts + (((p::bigint * 7919) % 400000) * interval '1 second'),
  0,
  t.ts,
  t.ts
FROM generate_series(1, (:n_posts / 3)) p
CROSS JOIN LATERAL (
  SELECT now() - interval '3 years'
       + (((p::bigint * 2654435761) % 94608000) * interval '1 second') AS ts
) t;

-- Comments hang off a root in the SAME group (the container invariant).
INSERT INTO posts (id, container_type, container_id, group_id, parent_id,
                   author_id, body_raw, body_html, bumped_at, reply_count,
                   created_at, updated_at)
SELECT
  (:n_posts / 3) + c,
  'group',
  r.group_id,
  r.group_id,
  r.id,
  3 + ((c::bigint * 40503) % (:n_users - 2)),
  'comment ' || c,
  '<p>comment ' || c || '</p>',
  r.created_at,
  0,
  r.created_at + interval '1 hour',
  r.created_at + interval '1 hour'
FROM generate_series(1, :n_posts - (:n_posts / 3)) c
JOIN posts r ON r.id = 1 + ((c::bigint * 6364136223) % (:n_posts / 3));

-- ------------------------------------------------ the viewers' own activity
-- 200 posts each, inside their own groups, half roots and half comments, so
-- the "touched" walk has both shapes to climb.
UPDATE posts SET author_id = 1
 WHERE id IN (
   SELECT id FROM posts
    WHERE group_id BETWEEN 1 AND 12 AND parent_id IS NULL
    ORDER BY id LIMIT 100
 );
UPDATE posts SET author_id = 1
 WHERE id IN (
   SELECT id FROM posts
    WHERE group_id BETWEEN 1 AND 12 AND parent_id IS NOT NULL
    ORDER BY id LIMIT 100
 );
UPDATE posts SET author_id = 2
 WHERE id IN (
   SELECT id FROM posts
    WHERE group_id BETWEEN 1 AND 12 AND parent_id IS NULL AND author_id <> 1
    ORDER BY id LIMIT 100
 );
UPDATE posts SET author_id = 2
 WHERE id IN (
   SELECT id FROM posts
    WHERE group_id BETWEEN 1 AND 12 AND parent_id IS NOT NULL AND author_id <> 1
    ORDER BY id LIMIT 100
 );

-- 500 reactions for the heavy viewer, 50 for the light one, plus background
-- reactions from everyone else so `reactions` is not a 500-row table.
INSERT INTO reactions (post_id, user_id, emoji)
SELECT v.id, 1, 'ok'
  FROM (SELECT id FROM posts WHERE group_id BETWEEN 1 AND 12
         ORDER BY id DESC LIMIT 500) v
ON CONFLICT DO NOTHING;

INSERT INTO reactions (post_id, user_id, emoji)
SELECT v.id, 2, 'ok'
  FROM (SELECT id FROM posts WHERE group_id BETWEEN 1 AND 12
         ORDER BY id DESC LIMIT 50) v
ON CONFLICT DO NOTHING;

INSERT INTO reactions (post_id, user_id, emoji)
SELECT p.id, 3 + ((p.id::bigint * 13 + s) % (:n_users - 2)), 'heart'
  FROM posts p, generate_series(1, 2) s
 WHERE p.id % 5 = 0
ON CONFLICT DO NOTHING;

-- reply_count, so the `popular` sort has something to sort on.
UPDATE posts r SET reply_count = c.n
  FROM (SELECT parent_id, count(*) n FROM posts WHERE parent_id IS NOT NULL
         GROUP BY parent_id) c
 WHERE r.id = c.parent_id;

-- bumped_at on a root reflects its newest comment, as the write path does.
UPDATE posts r SET bumped_at = GREATEST(r.bumped_at, c.newest)
  FROM (SELECT parent_id, max(created_at) newest FROM posts
         WHERE parent_id IS NOT NULL GROUP BY parent_id) c
 WHERE r.id = c.parent_id;

SELECT setval(pg_get_serial_sequence('posts','id'), (SELECT max(id) FROM posts));
SELECT setval(pg_get_serial_sequence('users','id'), (SELECT max(id) FROM users));
SELECT setval(pg_get_serial_sequence('groups','id'), (SELECT max(id) FROM groups));

ALTER TABLE posts ENABLE TRIGGER posts_enforce_container_trg;

ANALYZE;

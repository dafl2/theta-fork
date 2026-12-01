-- ===========================================================================
-- The rest of the corpus, for the sweep that follows the feed.
--
-- tools/feed-bench/seed.sql populates users, groups, memberships, posts and
-- reactions — enough to benchmark the feed and nothing else. Stage has 5 DM
-- conversations and a handful of notifications, so a green run there is not
-- evidence about any of these paths either. This adds the tables the other
-- prime suspects read, at a size proportional to the post corpus:
--
--   notifications   1 per 3 posts, ~1000 of them the viewer's own
--   conversations   1 per 300 posts, 20 messages each, 2 participants
--   events          1 per 1000 posts, attached to a group, RSVPs
--   documents       1 per 500 posts
--
-- Parameterised by :n_posts so the same file works at both sizes.
-- ===========================================================================
\set ON_ERROR_STOP on

-- Re-runnable: the inserts below use explicit ids, so a second run would
-- collide rather than top up. Throwaway databases only — bench.ts and
-- setup.sh both assert the theta_bench_ prefix and so does this.
DO $$ BEGIN
  IF NOT starts_with(current_database(), 'theta_bench_') THEN
    RAISE EXCEPTION 'refusing: % is not a throwaway bench database', current_database();
  END IF;
END $$;
TRUNCATE notifications, conversations, conversation_participants, messages,
         events, event_groups, event_rsvps RESTART IDENTITY CASCADE;

-- ------------------------------------------------------------ notifications
-- Everybody gets some; users 1 and 2 (the benchmark viewers) get a realistic
-- personal backlog, because `GET /theta/notifications` reads one user's rows
-- and its cost must be set by THAT, not by how many notifications the platform
-- has ever produced.
INSERT INTO notifications (user_id, notification_type, read, actor_id,
                           group_id, root_post_id, post_id, data, created_at)
SELECT 3 + ((n::bigint * 40503) % 4998),
       1 + (n % 16),
       (n % 3 <> 0),
       3 + ((n::bigint * 7919) % 4998),
       1 + ((n::bigint * 2654435761) % 60),
       NULL, NULL, '{}'::jsonb,
       now() - ((n % 500000) * interval '1 minute')
  FROM generate_series(1, :n_posts / 3) n;

INSERT INTO notifications (user_id, notification_type, read, actor_id,
                           group_id, root_post_id, post_id, data, created_at)
SELECT v, 1 + (n % 16), (n % 4 <> 0),
       3 + ((n::bigint * 7919) % 4998),
       1 + (n % 12), NULL, NULL, '{}'::jsonb,
       now() - (n * interval '17 minutes')
  FROM generate_series(1, 2) v, generate_series(1, 1000) n;

-- ------------------------------------------------------------- conversations
INSERT INTO conversations (id, created_by_id, last_message_at, message_count,
                           created_at, updated_at)
SELECT c, 3 + ((c::bigint * 40503) % 4998),
       now() - ((c % 200000) * interval '1 minute'), 20,
       now() - ((c % 200000) * interval '1 minute') - interval '1 day',
       now() - ((c % 200000) * interval '1 minute')
  FROM generate_series(1, :n_posts / 300) c;

-- Two participants each. Viewer 1 is in every 10th conversation, viewer 2 in
-- every 25th, so the inbox has a real length without being the whole table.
INSERT INTO conversation_participants (conversation_id, user_id, state, state_changed_at)
SELECT c.id, c.created_by_id, 'accepted', now() - interval '1 day'
  FROM conversations c
ON CONFLICT DO NOTHING;

INSERT INTO conversation_participants (conversation_id, user_id, state, state_changed_at)
SELECT c.id,
       CASE WHEN c.id % 10 = 0 THEN 1
            WHEN c.id % 25 = 0 THEN 2
            ELSE 3 + ((c.id::bigint * 104729) % 4998) END,
       'accepted', now() - interval '1 day'
  FROM conversations c
ON CONFLICT DO NOTHING;

-- Drop the degenerate self-conversations the modulus above can produce.
DELETE FROM conversation_participants a
 USING conversation_participants b
 WHERE a.conversation_id = b.conversation_id
   AND a.user_id = b.user_id
   AND a.id > b.id;

INSERT INTO messages (conversation_id, seq, author_id, kind, body_raw, body_html, created_at)
SELECT c.id, s,
       (SELECT p.user_id FROM conversation_participants p
         WHERE p.conversation_id = c.id ORDER BY p.id LIMIT 1 OFFSET (s % 2)),
       'regular', 'message ' || c.id || '/' || s,
       '<p>message ' || c.id || '/' || s || '</p>',
       c.last_message_at - ((20 - s) * interval '3 minutes')
  FROM conversations c, generate_series(1, 20) s
ON CONFLICT DO NOTHING;

UPDATE conversation_participants p
   SET last_read_message_id = (SELECT max(m.id) FROM messages m
                                WHERE m.conversation_id = p.conversation_id)
 WHERE p.user_id > 2;   -- leave the viewers with unread messages

-- -------------------------------------------------------------------- events
INSERT INTO events (id, author_id, title, description, location,
                    starts_at, ends_at, is_private, created_at, updated_at)
SELECT e, 3 + ((e::bigint * 40503) % 4998),
       'Event ' || e, 'description ' || e, 'Somewhere ' || e,
       -- Spread over a window that does NOT depend on how many events there
       -- are, so 300k and 1M have the same share of UPCOMING events and the
       -- two measurements are comparable.
       now() + (((e::bigint * 997) % 4000) * interval '1 hour') - interval '2000 hours',
       now() + (((e::bigint * 997) % 4000) * interval '1 hour') - interval '1998 hours',
       false, now() - interval '30 days', now() - interval '30 days'
  FROM generate_series(1, greatest(:n_posts / 1000, 1)) e;

INSERT INTO event_groups (event_id, group_id)
SELECT e.id, 1 + ((e.id::bigint * 2654435761) % 60) FROM events e
ON CONFLICT DO NOTHING;

INSERT INTO event_rsvps (event_id, user_id, status)
SELECT e.id, 3 + ((e.id::bigint * 13 + s) % 4998), 'going'
  FROM events e, generate_series(1, 10) s
ON CONFLICT DO NOTHING;

-- documents need an `uploads` row each (upload_id is NOT NULL), and the
-- documents endpoint reads one group's rows off
-- documents_group_id_created_at_idx — not a corpus-scaling suspect. Skipped.

SELECT setval(pg_get_serial_sequence('conversations','id'), (SELECT max(id) FROM conversations));
SELECT setval(pg_get_serial_sequence('events','id'), (SELECT max(id) FROM events));

ANALYZE;

SELECT (SELECT count(*) FROM notifications) notifications,
       (SELECT count(*) FROM notifications WHERE user_id = 1) viewer_notifs,
       (SELECT count(*) FROM conversations) conversations,
       (SELECT count(*) FROM messages) messages,
       (SELECT count(*) FROM conversation_participants WHERE user_id = 1) viewer_convs,
       (SELECT count(*) FROM events) events,
       (SELECT count(*) FROM event_rsvps) rsvps;

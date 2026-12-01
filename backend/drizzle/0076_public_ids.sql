-- ===========================================================================
-- RANDOM 15-DIGIT IDS FOR EVERYTHING THAT REACHES THE WIRE (OSO-883)
-- ===========================================================================
--
-- Until now every id was a sequence: `/opslag/187` told anyone we had about
-- 200 posts, and walking 1..N enumerated every post, profile and upload a
-- viewer could see. This migration REWRITES THE PRIMARY-KEY VALUES of every
-- table whose id reaches the API — it does not add a second "public" id
-- beside them. Every one of those ids is already on the wire as `id` (113
-- response fields, 37 path params, request bodies, string-built URLs, cursors),
-- so a column beside the PK would have meant a translation at each of those
-- points and a leak at every one somebody missed. Rewritten in place, `id`
-- stays the only identifier and there is nothing to translate.
--
-- THE RANGE is 10^14 .. 10^15-1: fifteen digits, never a leading zero, and
-- under 2^53 so it stays a JSON NUMBER that every installed client already
-- parses (`Number(id)` in the app's routes) — the OpenAPI type does not move.
-- Every id this migration or `gen_public_id` hands out is >= 10^14, and every
-- id that existed before it is far below, so "is this a legacy id?" is a
-- comparison, not a lookup.
--
-- `legacy_ids` keeps old -> new for every row that existed, forever: old
-- links in sent mail, shared posts and migrated bodies keep resolving through
-- it (next-app redirects), and nothing created after this migration has an
-- entry — so an old-style integer can only ever reach a pre-cutover row, and
-- the scheme re-opens no enumeration of new content.
--
-- MECHANICS. Runs as the migrator (table owner, BYPASSRLS — src/db/migrate.ts).
--   1. every remapped row gets its new id in legacy_ids;
--   2. every FK INTO a remapped table is dropped (definition kept), the child
--      columns and then the parents are rewritten through the map, and the FK
--      is re-added — which re-validates every reference as a check on the
--      whole rewrite;
--   3. ids stored WITHOUT an FK (polymorphic columns, JSONB, body text) are
--      rewritten explicitly below — each one listed, because a missed one
--      dangles silently;
--   4. user triggers are off for the rewrite (DISABLE/ENABLE, as 0035 does —
--      owner rights, not superuser): they derive rows from columns this also
--      rewrites directly, and several would stamp updated_at on every row.
--
-- All of it is one transaction; an abort leaves the old ids untouched.

-- ---------------------------------------------------------------------------
-- The generator
-- ---------------------------------------------------------------------------

-- 60 bits from gen_random_uuid() (pg_strong_random, a CSPRNG — built in, no
-- pgcrypto needed) folded into the fifteen-digit range. The modulo bias is
-- ~10^-4 relative, irrelevant for ids that only have to be unguessable.
CREATE FUNCTION random_public_id() RETURNS bigint
LANGUAGE sql VOLATILE PARALLEL SAFE AS $$
  SELECT 100000000000000 +
    (('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 15))::bit(60)::bigint
       % 900000000000000)
$$;--> statement-breakpoint

-- The column DEFAULT of every remapped table. Loops until the value is free
-- in THAT table: at 10^9 rows a collision is one insert in a million, and a
-- 500 for it would be a bug with no reproduction. SECURITY DEFINER so the
-- probe sees every row — under the app role RLS would hide the very row that
-- collides. The regclass argument is a validated relation, so the dynamic SQL
-- takes no caller text.
CREATE FUNCTION gen_public_id(tbl regclass) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  candidate bigint;
  taken boolean;
BEGIN
  LOOP
    candidate := random_public_id();
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE id = $1)', tbl)
      INTO taken USING candidate;
    IF NOT taken THEN
      RETURN candidate;
    END IF;
  END LOOP;
END
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- The map
-- ---------------------------------------------------------------------------

CREATE TABLE legacy_ids (
  entity text NOT NULL,
  old_id bigint NOT NULL,
  new_id bigint NOT NULL,
  CONSTRAINT legacy_ids_pkey PRIMARY KEY (entity, old_id),
  CONSTRAINT legacy_ids_new_key UNIQUE (entity, new_id)
);--> statement-breakpoint

-- Not secret — a pre-cutover id was public already — but only the resolver
-- reads it, so the app role gets SELECT and nothing else.
GRANT SELECT ON legacy_ids TO theta_app;--> statement-breakpoint

-- The time-ordered variant, for `messages` only. A DM thread pages, polls
-- and places its "Nye beskeder" divider on `id` order — on the server and in
-- every installed app (`list[0].id - 1`, `id > lastReadId`) — and nobody but a
-- participant can read a message, so there is nothing to enumerate: what a
-- sequence leaked there was the platform's DM VOLUME. Milliseconds since 2000
-- x 100 keeps the order, leaks no count (only the send time, which the message
-- shows anyway), and runs out in the 2280s.
--
-- The last two digits come from a sequence, not from random(): two messages
-- in one millisecond — a system line and the first message of a new
-- conversation are written in one transaction — then still come out in the
-- order they were written, and two concurrent sends in one millisecond cannot
-- draw the same number (the existence probe below cannot see an uncommitted
-- row). Only the sequence's last two digits show, which say nothing.
CREATE SEQUENCE messages_id_tick AS bigint CYCLE MINVALUE 0 MAXVALUE 99 START 0;--> statement-breakpoint
GRANT USAGE ON SEQUENCE messages_id_tick TO theta_app;--> statement-breakpoint

CREATE FUNCTION gen_time_public_id(tbl regclass) RETURNS bigint
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = public, pg_temp AS $$
DECLARE
  candidate bigint;
  taken boolean;
BEGIN
  LOOP
    candidate := 100000000000000
      + floor(extract(epoch FROM clock_timestamp() - timestamptz '2000-01-01 00:00:00+00') * 1000)::bigint * 100
      + nextval('messages_id_tick');
    EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE id = $1)', tbl)
      INTO taken USING candidate;
    IF NOT taken THEN
      RETURN candidate;
    END IF;
  END LOOP;
END
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 1. Old -> new, for every row of every remapped table
-- ---------------------------------------------------------------------------
--
-- WHICH TABLES: every one whose id reaches the API. Deliberately NOT here,
-- though their ids are on the wire too:
--   * invites, group_invite_links — the emailed/shared token is an HMAC OF THE
--     ROW ID (modules/auth/tokens.ts). A new id would kill every invitation
--     already sent. Only a group's admins ever see these ids.
--   * push_subscriptions, expo_push_subscriptions — the installed app keeps
--     `expo_N` in SecureStore and DELETEs it at logout (mobile AuthProvider);
--     a remapped id would leave a logged-out phone receiving pushes.
-- Tables whose ids never leave the server keep their sequences.
CREATE TEMP TABLE remapped (tbl text PRIMARY KEY) ON COMMIT DROP;--> statement-breakpoint
INSERT INTO remapped VALUES
  ('users'), ('groups'), ('posts'), ('uploads'), ('events'), ('conversations'),
  ('messages'), ('post_attachments'), ('message_attachments'), ('notifications'),
  ('sessions'), ('memberships'), ('group_rules'), ('documents'),
  ('document_folders'), ('custom_emojis'), ('polls'), ('moderation_flags'),
  ('moderation_words'), ('dm_reports'), ('broadcasts'), ('feedbacks'),
  ('data_exports'), ('group_bot_traces'), ('news_items');--> statement-breakpoint

-- A post's polls were shown in id order, and were all written in one
-- transaction — one `now()` — so created_at cannot order them. Stagger them a
-- microsecond apart in their old id order first; the app orders by created_at
-- from here on and stamps each new poll with clock_timestamp().
UPDATE polls p SET created_at = p.created_at + (o.rn - 1) * interval '1 microsecond'
FROM (SELECT id, row_number() OVER (PARTITION BY post_id ORDER BY id) AS rn FROM polls) o
WHERE o.id = p.id AND o.rn > 1;--> statement-breakpoint

-- Messages keep their order: each new id is its created_at millisecond x 100,
-- or one more than the id before it when that is higher — so messages that
-- share a millisecond are numbered in their old (insertion) order, and a
-- burst of more than a hundred in one millisecond (a bulk copy stamped with
-- one now()) runs on instead of colliding. `r + running max(base - r)` is that
-- recurrence as one window: strictly increasing, whatever the data.
INSERT INTO legacy_ids (entity, old_id, new_id)
SELECT 'messages', id,
       100000000000000 + r + max(base - r) OVER (ORDER BY base, id ROWS UNBOUNDED PRECEDING)
FROM (
  SELECT id, base, row_number() OVER (ORDER BY base, id) AS r
  FROM (
    SELECT id, floor(extract(epoch FROM created_at - timestamptz '2000-01-01 00:00:00+00') * 1000)::bigint * 100 AS base
    FROM messages
  ) b
) m;--> statement-breakpoint

-- Everything else: random. A draw that collides with one already taken is
-- skipped by ON CONFLICT and redrawn by the next pass.
DO $$
DECLARE
  t text;
  missing bigint;
BEGIN
  FOR t IN SELECT tbl FROM remapped WHERE tbl <> 'messages' ORDER BY tbl LOOP
    LOOP
      EXECUTE format(
        'INSERT INTO legacy_ids (entity, old_id, new_id)
         SELECT %L, x.id, random_public_id() FROM %I x
         WHERE NOT EXISTS (SELECT 1 FROM legacy_ids l WHERE l.entity = %L AND l.old_id = x.id)
         ON CONFLICT DO NOTHING', t, t, t);
      EXECUTE format(
        'SELECT count(*) FROM %I x
         WHERE NOT EXISTS (SELECT 1 FROM legacy_ids l WHERE l.entity = %L AND l.old_id = x.id)', t, t)
        INTO missing;
      EXIT WHEN missing = 0;
    END LOOP;
  END LOOP;
END
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 2. Triggers off, FKs into remapped tables off
-- ---------------------------------------------------------------------------

CREATE TEMP TABLE paused_triggers ON COMMIT DROP AS
SELECT tgrelid::regclass::text AS tbl, tgname
FROM pg_trigger
WHERE NOT tgisinternal AND tgenabled <> 'D'
  AND tgrelid::regclass::text IN (SELECT relname FROM pg_class c WHERE c.relnamespace = 'public'::regnamespace);--> statement-breakpoint

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM paused_triggers LOOP
    EXECUTE format('ALTER TABLE %I DISABLE TRIGGER %I', r.tbl, r.tgname);
  END LOOP;
END
$$;--> statement-breakpoint

CREATE TEMP TABLE dropped_fks ON COMMIT DROP AS
SELECT c.conrelid::regclass::text AS child,
       a.attname::text AS col,
       c.confrelid::regclass::text AS parent,
       c.conname::text AS conname,
       pg_get_constraintdef(c.oid) AS def
FROM pg_constraint c
JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
WHERE c.contype = 'f'
  AND c.connamespace = 'public'::regnamespace
  AND c.confrelid::regclass::text IN (SELECT tbl FROM remapped);--> statement-breakpoint

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM dropped_fks LOOP
    EXECUTE format('ALTER TABLE %I DROP CONSTRAINT %I', r.child, r.conname);
  END LOOP;
END
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 3. Rewrite: FK columns, then the keys themselves
-- ---------------------------------------------------------------------------

-- A group post's container_id IS its group_id (posts_group_container_matches),
-- so the two move in one statement; an event post's container_id is the
-- event's. Taken out of the generic walk below for that reason.
UPDATE posts p SET
  group_id = coalesce((SELECT new_id FROM legacy_ids WHERE entity = 'groups' AND old_id = p.group_id), p.group_id),
  container_id = coalesce(
    (SELECT new_id FROM legacy_ids
      WHERE entity = CASE p.container_type WHEN 'group' THEN 'groups' ELSE 'events' END
        AND old_id = p.container_id),
    p.container_id);--> statement-breakpoint

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM dropped_fks WHERE NOT (child = 'posts' AND col = 'group_id') LOOP
    EXECUTE format(
      'UPDATE %I x SET %I = l.new_id FROM legacy_ids l WHERE l.entity = %L AND x.%I = l.old_id',
      r.child, r.col, r.parent, r.col);
  END LOOP;
  FOR r IN SELECT tbl FROM remapped LOOP
    EXECUTE format(
      'UPDATE %I x SET id = l.new_id FROM legacy_ids l WHERE l.entity = %L AND x.id = l.old_id',
      r.tbl, r.tbl);
  END LOOP;
END
$$;--> statement-breakpoint

-- `uploads.scope_id` has no FK: a group for the group-scoped kinds, a
-- conversation for a DM attachment, NULL for the rest (schema/uploads.ts).
UPDATE uploads u SET scope_id = l.new_id
FROM legacy_ids l
WHERE u.scope_id = l.old_id
  AND l.entity = CASE WHEN u.scope_type = 'conversation' THEN 'conversations' ELSE 'groups' END
  AND u.scope_type IN ('group', 'document', 'emoji', 'cover', 'conversation');--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 4. Ids inside JSONB and text
-- ---------------------------------------------------------------------------

-- Rewrites every match of `pattern` — three groups: before, the id, after —
-- through the map. An id the map does not know (already new, or not a row)
-- is left as it is, so the function is idempotent.
CREATE FUNCTION pg_temp.remap_text(t text, pattern text, ent text) RETURNS text
LANGUAGE plpgsql AS $$
DECLARE
  parts text[];
  m text[];
  result text;
  i int := 1;
BEGIN
  IF t IS NULL OR t !~ pattern THEN
    RETURN t;
  END IF;
  parts := regexp_split_to_array(t, pattern);
  result := parts[1];
  FOR m IN SELECT regexp_matches(t, pattern, 'g') LOOP
    i := i + 1;
    result := result || m[1]
      || coalesce((SELECT new_id::text FROM legacy_ids WHERE entity = ent AND old_id = m[2]::bigint), m[2])
      || m[3] || parts[i];
  END LOOP;
  RETURN result;
END
$$;--> statement-breakpoint

-- Every user id and upload id a body can carry:
--   `@[42]`                      the stored mention (lib/markdown.ts)
--   `href="/profil/42"`, `data-user-id="42"`   the rendered mention
--   `"userId": 42`               a mention block (jsonb::text spacing)
--   `/theta/media/42`            a custom emoji, in HTML, blocks and URLs
CREATE FUNCTION pg_temp.remap_body(t text) RETURNS text
LANGUAGE sql AS $$
  SELECT pg_temp.remap_text(pg_temp.remap_text(pg_temp.remap_text(pg_temp.remap_text(pg_temp.remap_text(t,
    '(@\[)(\d{1,16})(\])', 'users'),
    '(href="/profil/)(\d{1,16})(")', 'users'),
    '(data-user-id=")(\d{1,16})(")', 'users'),
    '("userId": )(\d{1,16})()(?!\d)', 'users'),
    '(/theta/media/)(\d{1,16})()(?!\d)', 'uploads')
$$;--> statement-breakpoint

UPDATE posts SET
  body_raw = pg_temp.remap_body(body_raw),
  body_html = pg_temp.remap_body(body_html),
  body_blocks = pg_temp.remap_body(body_blocks::text)::jsonb
WHERE body_raw ~ '@\[\d' OR body_html ~ '(/profil/|data-user-id|/theta/media/)\d' OR body_blocks::text ~ '("userId": |/theta/media/)\d';--> statement-breakpoint

UPDATE messages SET
  body_raw = pg_temp.remap_body(body_raw),
  body_html = pg_temp.remap_body(body_html),
  body_blocks = pg_temp.remap_body(body_blocks::text)::jsonb
WHERE body_raw ~ '@\[\d' OR body_html ~ '(/profil/|data-user-id|/theta/media/)\d' OR body_blocks::text ~ '("userId": |/theta/media/)\d';--> statement-breakpoint

UPDATE events SET
  description = pg_temp.remap_body(description),
  description_html = pg_temp.remap_body(description_html),
  description_blocks = pg_temp.remap_body(description_blocks::text)::jsonb
WHERE description ~ '@\[\d' OR description_html ~ '(/profil/|data-user-id|/theta/media/)\d' OR description_blocks::text ~ '("userId": |/theta/media/)\d';--> statement-breakpoint

UPDATE broadcasts SET body_raw = pg_temp.remap_body(body_raw) WHERE body_raw ~ '@\[\d';--> statement-breakpoint

UPDATE moderation_flags SET snapshot_body_html = pg_temp.remap_body(snapshot_body_html)
WHERE snapshot_body_html ~ '(/profil/|data-user-id|/theta/media/)\d';--> statement-breakpoint

UPDATE reactions SET custom_emoji_url = pg_temp.remap_body(custom_emoji_url) WHERE custom_emoji_url ~ '/theta/media/\d';--> statement-breakpoint
UPDATE message_reactions SET custom_emoji_url = pg_temp.remap_body(custom_emoji_url) WHERE custom_emoji_url ~ '/theta/media/\d';--> statement-breakpoint
UPDATE user_emoji_frequencies SET custom_emoji_url = pg_temp.remap_body(custom_emoji_url) WHERE custom_emoji_url ~ '/theta/media/\d';--> statement-breakpoint
UPDATE feedbacks SET
  voice_url = pg_temp.remap_body(voice_url),
  image_urls = (SELECT array_agg(pg_temp.remap_body(u) ORDER BY o) FROM unnest(image_urls) WITH ORDINALITY AS x(u, o))
WHERE voice_url ~ '/theta/media/\d' OR array_to_string(image_urls, ' ') ~ '/theta/media/\d';--> statement-breakpoint

-- A notification's payload: top-level ids by key, and the excerpt's mentions.
CREATE FUNCTION pg_temp.remap_key(d jsonb, k text, ent text) RETURNS jsonb
LANGUAGE sql AS $$
  SELECT CASE
    WHEN d ->> k ~ '^\d{1,16}$' AND EXISTS (SELECT 1 FROM legacy_ids WHERE entity = ent AND old_id = (d ->> k)::bigint)
      THEN jsonb_set(d, ARRAY[k], to_jsonb((SELECT new_id FROM legacy_ids WHERE entity = ent AND old_id = (d ->> k)::bigint)))
    ELSE d
  END
$$;--> statement-breakpoint

UPDATE notifications SET data =
  pg_temp.remap_key(pg_temp.remap_key(pg_temp.remap_key(pg_temp.remap_key(pg_temp.remap_key(pg_temp.remap_key(
    CASE WHEN data ? 'excerpt' AND jsonb_typeof(data -> 'excerpt') = 'string'
      THEN jsonb_set(data, '{excerpt}', to_jsonb(pg_temp.remap_body(data ->> 'excerpt')))
      ELSE data END,
    'group_id', 'groups'), 'user_id', 'users'), 'event_id', 'events'),
    'conversation_id', 'conversations'), 'message_id', 'messages'), 'report_id', 'dm_reports')
WHERE data ?| ARRAY['excerpt', 'group_id', 'user_id', 'event_id', 'conversation_id', 'message_id', 'report_id'];--> statement-breakpoint

UPDATE broadcasts SET filters = jsonb_set(filters, '{targetGroupIds}', (
  SELECT coalesce(jsonb_agg(coalesce(to_jsonb(l.new_id), g.v) ORDER BY g.o), '[]'::jsonb)
  FROM jsonb_array_elements(filters -> 'targetGroupIds') WITH ORDINALITY AS g(v, o)
  LEFT JOIN legacy_ids l ON l.entity = 'groups' AND jsonb_typeof(g.v) = 'number' AND l.old_id = (g.v)::text::bigint
))
WHERE jsonb_typeof(filters -> 'targetGroupIds') = 'array';--> statement-breakpoint

-- Stored responses to replay: they carry old ids, and they expire in 24h anyway.
TRUNCATE idempotency_keys;--> statement-breakpoint

-- Queued jobs carry ids in their payloads (push, email, transcode, bot reply,
-- data export). Rewritten for the jobs still to run; finished ones are
-- history. The queue lives in `pgboss` unless PGBOSS_SCHEMA says otherwise —
-- a deployment that moved it drains its queue before migrating.
DO $$
DECLARE
  k record;
BEGIN
  IF to_regclass('pgboss.job') IS NULL THEN
    RETURN;
  END IF;
  FOR k IN SELECT * FROM (VALUES
    ('notificationId', 'notifications'), ('userId', 'users'), ('uploadId', 'uploads'),
    ('groupId', 'groups'), ('botUserId', 'users'), ('mentioningPostId', 'posts'),
    ('conversationId', 'conversations'), ('triggeringMessageId', 'messages'),
    ('exportId', 'data_exports')) AS v(key, ent)
  LOOP
    EXECUTE format(
      'UPDATE pgboss.job j SET data = jsonb_set(j.data, ARRAY[%L], to_jsonb(l.new_id))
       FROM legacy_ids l
       WHERE j.state IN (''created'', ''retry'', ''active'')
         AND jsonb_typeof(j.data -> %L) = ''number''
         AND l.entity = %L AND l.old_id = (j.data ->> %L)::bigint',
      k.key, k.key, k.ent, k.key);
  END LOOP;
END
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 5. FKs and triggers back; the keys draw from the generators from now on
-- ---------------------------------------------------------------------------

DO $$
DECLARE r record;
BEGIN
  FOR r IN SELECT * FROM dropped_fks LOOP
    EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I %s', r.child, r.conname, r.def);
  END LOOP;
  FOR r IN SELECT * FROM paused_triggers LOOP
    EXECUTE format('ALTER TABLE %I ENABLE TRIGGER %I', r.tbl, r.tgname);
  END LOOP;
  FOR r IN SELECT tbl FROM remapped LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN id DROP IDENTITY', r.tbl);
    EXECUTE format('ALTER TABLE %I ALTER COLUMN id SET DEFAULT %s(%L::regclass)', r.tbl,
      CASE r.tbl WHEN 'messages' THEN 'gen_time_public_id' ELSE 'gen_public_id' END, r.tbl);
  END LOOP;
END
$$;--> statement-breakpoint

-- ---------------------------------------------------------------------------
-- 6. The group slug is decoration now
-- ---------------------------------------------------------------------------
--
-- A group's address is `/grupper/{id}/{slug}`, where the slug is derived from
-- the CURRENT name on every render and nothing checks it but a redirect. The
-- stored slug survives only to resolve the links that were made with it —
-- `/grupper/albumklubben` in mail and on Facebook — so it is renamed to say
-- so, and a group created from now on has none.
ALTER TABLE groups RENAME COLUMN slug TO legacy_slug;--> statement-breakpoint
ALTER TABLE groups ALTER COLUMN legacy_slug DROP NOT NULL;--> statement-breakpoint
ALTER INDEX groups_slug_key RENAME TO groups_legacy_slug_key;--> statement-breakpoint
ALTER TABLE groups RENAME CONSTRAINT groups_slug_not_numeric TO groups_legacy_slug_not_numeric;
--> statement-breakpoint

-- Six SECURITY DEFINER lookups (0002, 0005, 0013, 0017, 0027, 0028) return a
-- `slug`/`group_slug` column, and a plpgsql body is not re-checked when a
-- column it names is renamed — they would fail at their first call. Their
-- `slug` becomes what the wire's deprecated `slug` is now, the id as text;
-- the signatures, owners and grants stay exactly as they were.
DO $$
DECLARE
  f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'app_invite_by_token_hash', 'app_decline_invite_by_token_hash',
    'app_group_invite_link_by_token_hash', 'app_group_stat_sub_groups',
    'app_admin_stat_top_groups', 'app_admin_stat_top_posts'
  ] LOOP
    EXECUTE regexp_replace(pg_get_functiondef(f::regproc), '\m(g|grp)\.slug\M', '\1.id::text', 'g');
  END LOOP;
END
$$;

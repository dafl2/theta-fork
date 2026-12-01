-- Proof that row-level security enforces the visibility rule.
-- Run as the OWNER role (BYPASSRLS) to seed, then as theta_app to check.
--   docker exec -i theta-postgres psql -U discourse -d theta_stage -v ON_ERROR_STOP=1 -X -f - < test/rls-proof.sql

BEGIN;

-- --- fixtures --------------------------------------------------------------
INSERT INTO users (id, name, email, active)
VALUES (1, 'Alice', 'alice@example.test', true),
       (2, 'Mallory', 'mallory@example.test', true),
       (3, 'Bob', 'bob@example.test', true)
ON CONFLICT (id) DO NOTHING;

INSERT INTO groups (id, name, legacy_slug, privacy_level)
VALUES (10, 'Aabent forum',   'aabent-forum',   'public_group'),
       (11, 'Lukket gruppe',  'lukket-gruppe',  'private_group'),
       (12, 'Hemmelig celle', 'hemmelig-celle', 'secret_group')
ON CONFLICT (id) DO NOTHING;

-- Alice is an active member of all three. Mallory is a member of nothing, and
-- carries a PENDING application to the private group — which must grant her
-- exactly nothing.
INSERT INTO memberships (user_id, group_id, role, status)
VALUES (1, 10, 'admin', 'active'),
       (1, 11, 'admin', 'active'),
       (1, 12, 'admin', 'active'),
       (2, 11, 'member', 'pending')
ON CONFLICT DO NOTHING;

INSERT INTO posts (id, container_type, container_id, group_id, author_id, body_raw, body_html)
VALUES (100, 'group', 10, 10, 1, 'offentligt', '<p>offentligt</p>'),
       (101, 'group', 11, 11, 1, 'privat',     '<p>privat</p>'),
       (102, 'group', 12, 12, 1, 'hemmeligt',  '<p>hemmeligt</p>')
ON CONFLICT (id) DO NOTHING;

INSERT INTO uploads (id, sha1, original_filename, url, filesize)
VALUES (200, 'deadbeef', 'privat.jpg', '/uploads/privat.jpg', 1234)
ON CONFLICT (id) DO NOTHING;

INSERT INTO post_attachments (id, post_id, upload_id, position)
VALUES (300, 101, 200, 0)
ON CONFLICT (id) DO NOTHING;

-- A conversation between Alice and Bob. Mallory is not in it.
INSERT INTO conversations (id, created_by_id) VALUES (400, 1) ON CONFLICT (id) DO NOTHING;
INSERT INTO conversation_participants (conversation_id, user_id, state)
VALUES (400, 1, 'accepted'), (400, 3, 'pending')
ON CONFLICT DO NOTHING;
INSERT INTO messages (id, conversation_id, seq, author_id, body_raw, body_html)
VALUES (500, 400, 1, 1, 'hej bob', '<p>hej bob</p>')
ON CONFLICT (id) DO NOTHING;

COMMIT;

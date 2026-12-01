import { afterAll, beforeAll, describe, expect, it } from "vitest";
import postgres from "postgres";

/**
 * OSO-1676: `posts_all` asks "may this viewer see the content of group G /
 * event E?" through two once-per-statement SETS (drizzle/0167) instead of the
 * per-row functions it used to call. A set that drifts from the function it
 * restates is a silent leak or a silent outage, so this pins them together:
 * for every (viewer, group) and (viewer, event) in a fixture that exercises
 * every arm, membership in the set must equal the per-row answer.
 *
 * Same shape as rls-coverage's "fast membership predicate" test. If this
 * fails, fix the set function; do not relax the test.
 */
const ADMIN_URL =
  process.env.DATABASE_ADMIN_URL ??
  "postgres://theta:theta@127.0.0.1:5432/theta_stage";
const APP_URL =
  process.env.DATABASE_URL ??
  "postgres://theta_app:theta_app@127.0.0.1:5432/theta_stage";

const admin = postgres(ADMIN_URL, { max: 1, prepare: false });
const app = postgres(APP_URL, { max: 1, prepare: false });

async function asViewer<T>(
  viewerId: number | null,
  fn: (tx: postgres.TransactionSql) => Promise<T>,
): Promise<T> {
  return app.begin(async (tx) => {
    await tx`select set_config('app.user_id', ${viewerId == null ? "" : String(viewerId)}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

// --- the cast --------------------------------------------------------------
const MEMBER = 9167001; // active in PRIVATE and PARENT
const PENDING = 9167002; // pending in PRIVATE
const PARENT_ONLY = 9167003; // active in PARENT only: sees its members-only public child
const INVITEE = 9167004; // on INVITE_EVENT's list
const RSVPER = 9167005; // going to OPEN_EVENT, interested in PRIVATE_PUBLIC_EVENT, not_going to OPEN_EVENT_2
const AUTHOR = 9167006; // wrote AUTHORED_EVENT, member of nothing
const STAGED = 9167007; // on INVITE_EVENT's list too, but a staged account
const OUTSIDER = 9167008;
const VIEWERS = [null, MEMBER, PENDING, PARENT_ONLY, INVITEE, RSVPER, AUTHOR, STAGED, OUTSIDER];

const PUBLIC_G = 9167010;
const PRIVATE_G = 9167011;
const SECRET_G = 9167012;
const PARENT_G = 9167013; // public, top-level
const CHILD_OPEN = 9167014; // public sub-group, audience open
const CHILD_MEMBERS = 9167015; // public sub-group, audience members_only
const DELETED_PUBLIC = 9167016;
const PRIVATE_SHOWS_PUBLIC = 9167017; // private, allow_public_posts (the default)
const GROUPS = [PUBLIC_G, PRIVATE_G, SECRET_G, PARENT_G, CHILD_OPEN, CHILD_MEMBERS, DELETED_PUBLIC, PRIVATE_SHOWS_PUBLIC];

const PRIVATE_EVENT = 9167100; // is_private, in PRIVATE
const MEMBERS_EVENT = 9167101; // not private, in PRIVATE
const OPEN_EVENT = 9167102; // not private, in PUBLIC
const CHILD_EVENT = 9167103; // not private, in CHILD_MEMBERS
const INVITE_EVENT = 9167104; // invite_only, in SECRET
const AUTHORED_EVENT = 9167105; // private, in SECRET, by AUTHOR
const PRIVATE_PUBLIC_EVENT = 9167106; // is_public, not private, in PRIVATE_SHOWS_PUBLIC
const PRIVATE_FLAG_PUBLIC_EVENT = 9167107; // is_public AND is_private, in PRIVATE_SHOWS_PUBLIC
const OPEN_EVENT_2 = 9167108; // is_public, not private, in SECRET
const ORPHAN_EVENT = 9167109; // in no group
const EVENTS = [
  PRIVATE_EVENT, MEMBERS_EVENT, OPEN_EVENT, CHILD_EVENT, INVITE_EVENT, AUTHORED_EVENT,
  PRIVATE_PUBLIC_EVENT, PRIVATE_FLAG_PUBLIC_EVENT, OPEN_EVENT_2, ORPHAN_EVENT,
];
const USERS = [MEMBER, PENDING, PARENT_ONLY, INVITEE, RSVPER, AUTHOR, STAGED, OUTSIDER];

async function cleanup(): Promise<void> {
  await admin.begin(async (tx) => {
    await tx`DELETE FROM events WHERE id IN ${tx(EVENTS)}`;
    await tx`DELETE FROM groups WHERE id IN ${tx([CHILD_OPEN, CHILD_MEMBERS])}`;
    await tx`DELETE FROM groups WHERE id IN ${tx(GROUPS)}`;
    await tx`DELETE FROM users WHERE id IN ${tx(USERS)}`;
  });
}

beforeAll(async () => {
  await cleanup();
  await admin.begin(async (tx) => {
    await tx`INSERT INTO users (id, first_name, last_name, email, active, staged) VALUES
      (${MEMBER},      'Set', 'Member',     'set-member@example.test',     true, false),
      (${PENDING},     'Set', 'Pending',    'set-pending@example.test',    true, false),
      (${PARENT_ONLY}, 'Set', 'ParentOnly', 'set-parent@example.test',     true, false),
      (${INVITEE},     'Set', 'Invitee',    'Set-Invitee@Example.test',    true, false),
      (${RSVPER},      'Set', 'Rsvper',     'set-rsvper@example.test',     true, false),
      (${AUTHOR},      'Set', 'Author',     'set-author@example.test',     true, false),
      (${STAGED},      'Set', 'Staged',     'set-staged@example.test',     true, true),
      (${OUTSIDER},    'Set', 'Outsider',   'set-outsider@example.test',   true, false)`;

    await tx`INSERT INTO groups (id, name, legacy_slug, privacy_level, allow_public_posts) VALUES
      (${PUBLIC_G},             'set public',   'set-public',   'public_group',  true),
      (${PRIVATE_G},            'set private',  'set-private',  'private_group', false),
      (${SECRET_G},             'set secret',   'set-secret',   'secret_group',  true),
      (${PARENT_G},             'set parent',   'set-parent',   'public_group',  true),
      (${DELETED_PUBLIC},       'set deleted',  'set-deleted',  'public_group',  true),
      (${PRIVATE_SHOWS_PUBLIC}, 'set showcase', 'set-showcase', 'private_group', true)`;
    await tx`UPDATE groups SET deleted_at = now() WHERE id = ${DELETED_PUBLIC}`;
    await tx`INSERT INTO groups (id, name, legacy_slug, privacy_level, parent_id, audience) VALUES
      (${CHILD_OPEN},    'set child open',    'set-child-open',    'public_group', ${PARENT_G}, 'open'),
      (${CHILD_MEMBERS}, 'set child members', 'set-child-members', 'public_group', ${PARENT_G}, 'members_only')`;

    await tx`INSERT INTO memberships (user_id, group_id, role, status) VALUES
      (${MEMBER},      ${PRIVATE_G}, 'member', 'active'),
      (${MEMBER},      ${PARENT_G},  'member', 'active'),
      (${PENDING},     ${PRIVATE_G}, 'member', 'pending'),
      (${PARENT_ONLY}, ${PARENT_G},  'member', 'active')`;

    await tx`INSERT INTO events (id, author_id, title, starts_at, is_private, is_public, invite_only) VALUES
      (${PRIVATE_EVENT},             ${MEMBER}, 'set private',        now(), true,  false, false),
      (${MEMBERS_EVENT},             ${MEMBER}, 'set members',        now(), false, false, false),
      (${OPEN_EVENT},                ${MEMBER}, 'set open',           now(), false, false, false),
      (${CHILD_EVENT},               ${MEMBER}, 'set child',          now(), false, false, false),
      (${INVITE_EVENT},              ${MEMBER}, 'set invite',         now(), false, false, true),
      (${AUTHORED_EVENT},            ${AUTHOR}, 'set authored',       now(), true,  false, false),
      (${PRIVATE_PUBLIC_EVENT},      ${MEMBER}, 'set public',         now(), false, true,  false),
      (${PRIVATE_FLAG_PUBLIC_EVENT}, ${MEMBER}, 'set private public', now(), true,  true,  false),
      (${OPEN_EVENT_2},              ${MEMBER}, 'set open 2',         now(), false, true,  false),
      (${ORPHAN_EVENT},              ${MEMBER}, 'set orphan',         now(), false, false, false)`;
    await tx`INSERT INTO event_groups (event_id, group_id) VALUES
      (${PRIVATE_EVENT},             ${PRIVATE_G}),
      (${MEMBERS_EVENT},             ${PRIVATE_G}),
      (${OPEN_EVENT},                ${PUBLIC_G}),
      (${CHILD_EVENT},               ${CHILD_MEMBERS}),
      (${INVITE_EVENT},              ${SECRET_G}),
      (${AUTHORED_EVENT},            ${SECRET_G}),
      (${PRIVATE_PUBLIC_EVENT},      ${PRIVATE_SHOWS_PUBLIC}),
      (${PRIVATE_FLAG_PUBLIC_EVENT}, ${PRIVATE_SHOWS_PUBLIC}),
      (${OPEN_EVENT_2},              ${SECRET_G})`;
    await tx`INSERT INTO event_invitees (event_id, email) VALUES
      (${INVITE_EVENT}, 'set-invitee@example.test'),
      (${INVITE_EVENT}, 'set-staged@example.test')`;
    await tx`INSERT INTO event_rsvps (event_id, user_id, status) VALUES
      (${PRIVATE_PUBLIC_EVENT},      ${RSVPER}, 'interested'),
      (${PRIVATE_FLAG_PUBLIC_EVENT}, ${RSVPER}, 'going'),
      (${OPEN_EVENT_2},              ${RSVPER}, 'not_going')`;
  });
});

afterAll(async () => {
  await cleanup();
  await admin.end();
  await app.end();
});

describe("the posts_all viewer sets match the per-row functions they restate", () => {
  it("app_viewer_content_group_ids() ⇔ app_can_see_group_content, every viewer × group", async () => {
    const disagreements: string[] = [];
    const verdicts: boolean[] = [];
    for (const viewer of VIEWERS) {
      const rows = await asViewer(viewer, (tx) => tx<{ id: string; fast: boolean; slow: boolean }[]>`
        SELECT g.id::text AS id,
               (g.id IN (SELECT app_viewer_content_group_ids())) AS fast,
               app_can_see_group_content(g.id) AS slow
        FROM unnest(${GROUPS}::bigint[]) AS g(id)`);
      for (const r of rows) {
        verdicts.push(r.slow);
        if (r.fast !== r.slow) disagreements.push(`viewer=${viewer ?? "anon"} group=${r.id}: set=${r.fast} fn=${r.slow}`);
      }
    }
    expect(verdicts).toContain(true);
    expect(verdicts).toContain(false);
    expect(disagreements).toEqual([]);
  });

  it("app_viewer_event_ids() ⇔ app_can_see_event, every viewer × event", async () => {
    const disagreements: string[] = [];
    const admitted = new Set<string>();
    let refused = 0;
    for (const viewer of VIEWERS) {
      const rows = await asViewer(viewer, (tx) => tx<{ id: string; fast: boolean; slow: boolean }[]>`
        SELECT e.id::text AS id,
               (e.id IN (SELECT app_viewer_event_ids())) AS fast,
               app_can_see_event(e.id) AS slow
        FROM unnest(${EVENTS}::bigint[]) AS e(id)`);
      for (const r of rows) {
        if (r.slow) admitted.add(`${viewer ?? "anon"}:${r.id}`);
        else refused++;
        if (r.fast !== r.slow) disagreements.push(`viewer=${viewer ?? "anon"} event=${r.id}: set=${r.fast} fn=${r.slow}`);
      }
    }
    expect(disagreements).toEqual([]);
    // The matrix has to reach every arm, or agreement proves nothing.
    expect(refused).toBeGreaterThan(0);
    expect(admitted).toContain(`${AUTHOR}:${AUTHORED_EVENT}`); // author
    expect(admitted).toContain(`${INVITEE}:${INVITE_EVENT}`); // invited
    expect(admitted).not.toContain(`${STAGED}:${INVITE_EVENT}`); // staged invitee
    expect(admitted).toContain(`${MEMBER}:${PRIVATE_EVENT}`); // private, member
    expect(admitted).not.toContain(`${PENDING}:${PRIVATE_EVENT}`); // private, pending
    expect(admitted).toContain(`anon:${OPEN_EVENT}`); // shared in a public group
    expect(admitted).toContain(`${PARENT_ONLY}:${CHILD_EVENT}`); // members-only sub-group, parent member
    expect(admitted).not.toContain(`${OUTSIDER}:${CHILD_EVENT}`);
    expect(admitted).toContain(`${RSVPER}:${PRIVATE_PUBLIC_EVENT}`); // public event, RSVP'd
    expect(admitted).not.toContain(`${RSVPER}:${PRIVATE_FLAG_PUBLIC_EVENT}`); // private wins
    expect(admitted).not.toContain(`${RSVPER}:${OPEN_EVENT_2}`); // not_going
  });
});

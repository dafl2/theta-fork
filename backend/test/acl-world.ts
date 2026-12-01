import type { FastifyInstance } from "fastify";
import { hashToken, mintToken } from "../src/auth/tokens.ts";
import { admin } from "./factories.ts";
import { insertSealedMessages } from "./dm-crypto-helpers.ts";

/**
 * THE ACCESS-CONTROL WORLD — one fixture, every actor, every privacy level.
 *
 * Built for the permission matrix in `acl-matrix.test.ts`. Everything private
 * carries a CANARY: a token that appears nowhere else in the database, so a
 * leak is detected by scanning the response BODY rather than by knowing each
 * endpoint's shape. An endpoint that invents a new field next week is still
 * covered.
 *
 * Seeded on the ADMIN connection (owner, BYPASSRLS) — a fixture must be able
 * to build the secret group the code under test then fails to see.
 */

/** Every canary is `zq` + a lowercase word, so it survives slugify, markdown,
 * HTML sanitising, JSON encoding and to_tsvector unchanged. */
export const CANARY_RE = /zq[a-z0-9]+/g;

export type GroupKey = "pub" | "priv" | "sec" | "parent" | "child";

export interface WorldGroup {
  key: GroupKey;
  id: number;
  slug: string;
  name: string;
  privacy: "public_group" | "private_group" | "secret_group";
  rootPostId: number;
  commentId: number;
  eventId: number;
  messageId?: number;
}

export interface WorldActor {
  key: string;
  id: number | null;
  /** Cookie header, or null for anonymous. */
  cookie: string | null;
}

export interface World {
  groups: Record<GroupKey, WorldGroup>;
  actors: WorldActor[];
  actor: Record<string, WorldActor>;
  conversationId: number;
  dmMessageId: number;
  /** canary -> the set of actor keys allowed to see it. */
  allowed: Map<string, Set<string>>;
}

async function session(userId: number): Promise<string> {
  const token = mintToken();
  await admin`
    INSERT INTO sessions (user_id, token_hash, expires_at)
    VALUES (${userId}, ${hashToken(token)}, now() + interval '1 day')`;
  return `_t=${token}`;
}

async function mkUser(
  key: string,
  opts: { admin?: boolean } = {},
): Promise<WorldActor> {
  // THE NAME CARRIES THE CANARY NOW. It used to be the username; O-22
  // dropped that column, and `name` is the only human label an account has —
  // which is exactly the thing the matrix asserts is public.
  const rows = await admin<{ id: number }[]>`
    INSERT INTO users (first_name, email, active, admin)
    VALUES (${`zq${key}user`},
            ${`zq${key}mail@example.test`}, true, ${opts.admin ?? false})
    RETURNING id`;
  const id = Number(rows[0]!.id);
  return { key, id, cookie: await session(id) };
}

async function upload(name: string): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, content_type, filesize)
    VALUES (${name}, ${`${name}.png`}, ${`/uploads/${name}.png`}, 'png', 'image/png', 1024)
    RETURNING id`;
  return Number(rows[0]!.id);
}

/**
 * Actors, in the order the matrix reports them. `anon` is a real actor.
 */
export const ACTOR_KEYS = [
  "anon",
  "outsider",
  "pending",
  "member",
  "banned",
  "expelled",
  "gmod",
  "gadmin",
  "padmin",
  "siteadmin",
] as const;

/** Actors with an ACTIVE membership in the group they are seeded into. */
const ACTIVE = new Set(["member", "gmod", "gadmin"]);

export async function buildWorld(_app: FastifyInstance): Promise<World> {
  const actors: WorldActor[] = [
    { key: "anon", id: null, cookie: null },
  ];
  for (const key of ACTOR_KEYS.slice(1)) {
    actors.push(await mkUser(key, { admin: key === "siteadmin" }));
  }
  // Two DM participants and one blocked outsider.
  const dma = await mkUser("dma");
  const dmb = await mkUser("dmb");
  const dmc = await mkUser("dmc");
  actors.push(dma, dmb, dmc);

  const actor = Object.fromEntries(actors.map((a) => [a.key, a])) as Record<
    string,
    WorldActor
  >;

  // --- groups --------------------------------------------------------------
  const specs: Array<{
    key: GroupKey;
    privacy: WorldGroup["privacy"];
    parent?: GroupKey;
  }> = [
    { key: "pub", privacy: "public_group" },
    { key: "priv", privacy: "private_group" },
    { key: "sec", privacy: "secret_group" },
    { key: "parent", privacy: "private_group" },
    { key: "child", privacy: "private_group", parent: "parent" },
  ];

  const groups = {} as Record<GroupKey, WorldGroup>;

  for (const spec of specs) {
    const slug = `zq${spec.key}group`;
    const rows = await admin<{ id: number }[]>`
      INSERT INTO groups (name, legacy_slug, description, privacy_level, parent_id,
                          base_location, custom_emojis_enabled)
      VALUES (${slug}, ${slug}, ${`beskrivelse zq${spec.key}desc`},
              ${spec.privacy},
              ${spec.parent ? groups[spec.parent]!.id : null},
              ${`kommune:zq${spec.key}sted`}, true)
      RETURNING id`;
    const id = Number(rows[0]!.id);

    // memberships
    const seeded: Array<[string, string, string]> = [
      ["pending", "pending", "member"],
      ["member", "active", "member"],
      ["banned", "banned", "member"],
      ["expelled", "expelled", "member"],
      ["gmod", "active", "moderator"],
      ["gadmin", "active", "admin"],
      ["dma", "active", "member"],
      ["dmb", "active", "member"],
    ];
    for (const [key, status, role] of seeded) {
      await admin`
        INSERT INTO memberships (user_id, group_id, status, role,
                                 application_answers, ban_reason)
        VALUES (${actor[key]!.id}, ${id}, ${status}, ${role},
                ${/**
                   * A RECORD, not an array of {question, answer}. That is what
                   * `memberships.application_answers` is declared to hold
                   * (`db/schema/groups.ts`: `jsonb().$type<Record<string,
                   * string>>()`), what the ETL parses into
                   * (`etl/loaders/groups.ts`), and what
                   * `MembershipSchema.applicationAnswers` validates on the way
                   * out (`z.record(z.string(), z.string())`).
                   *
                   * It was an array here, and the legacy `/theta` members route
                   * had no response schema, so it serialised the wrong shape
                   * happily and nothing noticed. Pointing this file's matrix at
                   * `GET /api/v1/groups/{ref}/members` at Step 4 turned it into
                   * a 500 for every admin — the response validator refusing the
                   * FIXTURE, not the product. Corrected here rather than
                   * widened in the schema.
                   */
                  JSON.stringify({ "hvorfor?": `zq${spec.key}answer` })},
                ${status === "banned" ? `zq${spec.key}banreason` : null})`;
    }
    // The parent-group admin holds admin on `parent` ONLY.
    if (spec.key === "parent") {
      await admin`
        INSERT INTO memberships (user_id, group_id, status, role)
        VALUES (${actor.padmin!.id}, ${id}, 'active', 'admin')`;
    }

    // root post + comment. `published_at` is stamped for the same reason
    // `factories.createPost` stamps it (OSO-490): every row in this world is a
    // POSTED one, and a NULL would mean "waiting on a transcode" — a state
    // that hides the row from everybody but its author and would turn this
    // whole matrix into an assertion about one predicate instead of the ACL.
    const postRows = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, author_id,
                         body_raw, body_html, published_at)
      VALUES ('group', ${id}, ${id}, ${actor.member!.id},
              ${`kanariefugl zq${spec.key}post`},
              ${`<p>kanariefugl zq${spec.key}post</p>`}, now())
      RETURNING id`;
    const rootPostId = Number(postRows[0]!.id);

    const commentRows = await admin<{ id: number }[]>`
      INSERT INTO posts (container_type, container_id, group_id, parent_id,
                         author_id, body_raw, body_html, published_at)
      VALUES ('group', ${id}, ${id}, ${rootPostId}, ${actor.member!.id},
              ${`kanariefugl zq${spec.key}comment`},
              ${`<p>kanariefugl zq${spec.key}comment</p>`}, now())
      RETURNING id`;
    const commentId = Number(commentRows[0]!.id);

    await admin`
      INSERT INTO reactions (post_id, user_id, emoji)
      VALUES (${rootPostId}, ${actor.member!.id}, 'heart')`;

    // event + event comment
    const eventRows = await admin<{ id: number }[]>`
      INSERT INTO events (author_id, title, description, location, starts_at, is_private)
      VALUES (${actor.member!.id}, ${`zq${spec.key}event`},
              ${`zq${spec.key}eventdesc`}, ${`zq${spec.key}eventsted`},
              now() + interval '7 days', false)
      RETURNING id`;
    const eventId = Number(eventRows[0]!.id);
    await admin`INSERT INTO event_groups (event_id, group_id) VALUES (${eventId}, ${id})`;
    await admin`
      INSERT INTO event_rsvps (event_id, user_id, status)
      VALUES (${eventId}, ${actor.member!.id}, 'going')`;
    await admin`
      INSERT INTO posts (container_type, container_id, group_id, author_id,
                         body_raw, body_html, published_at)
      VALUES ('event', ${eventId}, ${id}, ${actor.member!.id},
              ${`zq${spec.key}evcomment`}, ${`<p>zq${spec.key}evcomment</p>`},
              now())`;

    // document, its folder, emoji, moderation word, flag, invite, dm report
    const docUpload = await upload(`zq${spec.key}docfile`);
    /**
     * THE FOLDER IS GROUP CONTENT TOO — OSO-716. Its NAME is as much a
     * disclosure as the files under it ("Bestyrelsens lukkede sager"), so it
     * is seeded like everything else here and carried through the matrix.
     */
    const [folderRow] = await admin<{ id: number }[]>`
      INSERT INTO document_folders (group_id, name, created_by_id)
      VALUES (${id}, ${`zq${spec.key}folder`}, ${actor.member!.id})
      RETURNING id`;
    await admin`
      INSERT INTO documents (group_id, upload_id, uploaded_by_id, title, description,
                             folder_id)
      VALUES (${id}, ${docUpload}, ${actor.member!.id}, ${`zq${spec.key}doc`},
              ${`zq${spec.key}docdesc`}, ${Number(folderRow!.id)})`;

    const emojiUpload = await upload(`zq${spec.key}emojifile`);
    await admin`
      INSERT INTO custom_emojis (group_id, upload_id, created_by_id, shortcode)
      VALUES (${id}, ${emojiUpload}, ${actor.member!.id}, ${`zq${spec.key}emoji`})`;

    await admin`
      INSERT INTO moderation_words (group_id, word)
      VALUES (${id}, ${`zq${spec.key}word`})`;

    await admin`
      INSERT INTO moderation_flags (post_id, group_id, flagged_by_id, status, reason)
      VALUES (${rootPostId}, ${id}, ${actor.member!.id}, 'pending',
              ${`zq${spec.key}flag`})`;

    await admin`
      INSERT INTO invites (group_id, invited_by_id, email, token_hash, created_at, updated_at)
      VALUES (${id}, ${actor.gadmin!.id}, ${`zq${spec.key}invite@example.test`},
              ${`zq${spec.key}invitehash`}, now(), now())`;

    const convRows = await admin<{ id: number }[]>`
      INSERT INTO conversations (created_by_id) VALUES (${actor.dma!.id}) RETURNING id`;
    await admin`
      INSERT INTO dm_reports (conversation_id, reported_user_id, reported_by_id,
                              group_id, reason, messages_snapshot, status)
      VALUES (${Number(convRows[0]!.id)}, ${actor.dmc!.id}, ${actor.dmb!.id},
              ${id}, ${`zq${spec.key}dmreport`}, ${JSON.stringify([])}, 'pending')`;

    groups[spec.key] = {
      key: spec.key,
      id,
      slug,
      name: slug,
      privacy: spec.privacy,
      rootPostId,
      commentId,
      eventId,
    };
  }

  // --- a private conversation ---------------------------------------------
  const convRows = await admin<{ id: number }[]>`
    INSERT INTO conversations (created_by_id, last_message_at, message_count)
    VALUES (${actor.dma!.id}, now(), 1) RETURNING id`;
  const conversationId = Number(convRows[0]!.id);
  for (const key of ["dma", "dmb"]) {
    await admin`
      INSERT INTO conversation_participants (conversation_id, user_id, state)
      VALUES (${conversationId}, ${actor[key]!.id}, 'accepted')`;
  }
  const dmMessageId = (
    await insertSealedMessages(conversationId, [
      { seq: 1, authorId: actor.dma!.id, bodyRaw: "zqdmbody", bodyHtml: "<p>zqdmbody</p>" },
    ])
  )[0]!;
  await admin`
    UPDATE conversation_participants SET last_read_message_id = ${dmMessageId}
    WHERE conversation_id = ${conversationId} AND user_id = ${actor.dma!.id}`;

  // dmc is blocked by dma.
  await admin`
    INSERT INTO dm_blocks (user_id, blocked_user_id)
    VALUES (${actor.dma!.id}, ${actor.dmc!.id})`;

  // --- private user data ---------------------------------------------------
  for (const a of actors) {
    if (a.id == null) continue;
    await admin`
      INSERT INTO user_profiles (user_id, bio_text, mitid_cpr_hash, mitid_uuid,
                                 verified_at, base_location)
      VALUES (${a.id}, ${`bio zq${a.key}bio`}, ${`zq${a.key}cprhash`},
              ${`zq${a.key}mitiduuid`}, now(), ${`kommune:zq${a.key}sted`})
      ON CONFLICT (user_id) DO NOTHING`;
  }

  // --- who may see what ----------------------------------------------------
  const allowed = new Map<string, Set<string>>();
  const grant = (token: string, keys: string[]) =>
    allowed.set(token, new Set(keys));

  const everyone = ACTOR_KEYS.concat(["dma", "dmb", "dmc"] as never) as string[];

  for (const g of Object.values(groups)) {
    /**
     * CONTENT of a group: posts, comments, events, documents, emoji, member
     * lists, moderation, invites. Public groups are open; otherwise it takes an
     * ACTIVE membership.
     *
     * `padmin` (on `child`) is the documented exception in
     * `src/modules/groups/access.ts#contentRuleAllows`: an inherited group
     * admin reads a sub-group's content.
     *
     * `siteadmin` is NOT such an exception — the content rule has no staff arm
     * and neither do the policies. It is in this set because this map is a
     * LEAK DETECTOR, not a capability assertion: it says "seeing this token is
     * not a finding", and the sweep includes `/admin/*` probes where staff
     * legitimately does see group content. The negative — staff reading a
     * private group's posts through an ordinary read — is asserted directly in
     * acl-rls-backstop.test.ts. (Dropping `siteadmin` from this set makes the
     * sweep fail on `/api/v1/admin/stats`, which is the audited surface doing
     * its job — checked, not assumed.)
     */
    const contentViewers = [
      ...(g.privacy === "public_group" ? everyone : []),
      ...ACTIVE,
      "dma",
      "dmb",
      "siteadmin",
      ...(g.key === "child" || g.key === "parent" ? ["padmin"] : []),
    ];
    for (const kind of [
      "post",
      "comment",
      "evcomment",
      "event",
      "eventdesc",
      "eventsted",
      "doc",
      "docdesc",
      "docfile",
      "folder",
      "emoji",
      "emojifile",
      "answer",
    ]) {
      grant(`zq${g.key}${kind}`, contentViewers);
    }
    // Moderation surfaces are narrower still, but never wider than content.
    for (const kind of ["word", "flag", "banreason", "invite", "invitehash", "dmreport"]) {
      grant(`zq${g.key}${kind}`, [
        "gmod",
        "gadmin",
        "siteadmin",
        ...(g.key === "child" || g.key === "parent" ? ["padmin"] : []),
      ]);
    }
    /**
     * EXISTENCE of a group: its name, slug, description, location. A private
     * group's is deliberately public so it can be found and applied to
     * (visibility.ts, quirk Q5). A Skjult group's is LISTED to its members
     * only — the grant below — and opens for anybody by its random id, which
     * acl-matrix.test.ts allows on that one probe (`OPENS_BY_ID`, OSO-932).
     */
    const shellViewers = g.privacy === "secret_group" ? contentViewers : everyone;
    grant(`zq${g.key}group`, shellViewers);
    grant(`zq${g.key}desc`, shellViewers);
    grant(`zq${g.key}sted`, shellViewers);
  }

  grant("zqdmbody", ["dma", "dmb"]);

  for (const a of actors) {
    if (a.id == null) continue;
    // A user's own name is public. Their mail and MitID hashes are not.
    grant(`zq${a.key}mail`, [a.key]);
    grant(`zq${a.key}cprhash`, []);
    grant(`zq${a.key}mitiduuid`, []);
    grant(`zq${a.key}bio`, everyone);
    // `zq<actor>sted` collides with nothing: actor keys and group keys differ.
    if (!allowed.has(`zq${a.key}sted`)) grant(`zq${a.key}sted`, everyone);
  }
  // Display names are public by design (mentions, member lists, DM recipients).
  for (const a of actors) if (a.id != null) grant(`zq${a.key}user`, everyone);

  return { groups, actors, actor, conversationId, dmMessageId, allowed };
}

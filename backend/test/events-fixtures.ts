import { admin, uniq } from "./factories.ts";

/**
 * Seeds only, since step 4.
 *
 * This file also carried a tiny HTTP client — `createActor`, `csrf`, `get`,
 * `post`, `put`, `del` — that performed the double-submit handshake against
 * `GET /session/csrf.json` and signed in over `POST /session`. Both routes are
 * deleted, and the two files that still import from here
 * (test/api-v1-events.test.ts and test/notification-producers.test.ts) drive
 * `/api/v1` with their own helpers, because D6 replaced the token with a
 * header and D13 added an `Idempotency-Key` that a shared helper cannot decide
 * for them.
 *
 * What is left is what a fixture is for: rows, written through the ADMIN
 * connection (BYPASSRLS) for the same reason `test/factories.ts` uses it — a
 * test that cannot construct a secret group's event cannot prove the code
 * under test fails to see it.
 */

// --- rows -------------------------------------------------------------------

export async function createUpload(userId: number): Promise<number> {
  const name = uniq("fil");
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (user_id, sha1, original_filename, url, extension,
                         content_type, filesize)
    VALUES (${userId}, ${uniq("sha")}, ${`${name}.pdf`}, ${`/uploads/${name}.pdf`},
            'pdf', 'application/pdf', 1234)
    RETURNING id`;
  return Number(rows[0]!.id);
}

export interface SeededEvent {
  id: number;
  title: string;
}

export async function seedEvent(input: {
  authorId: number;
  groupIds: number[];
  title?: string;
  startsAt?: Date;
  isPrivate?: boolean;
  capacity?: number | null;
}): Promise<SeededEvent> {
  const title = input.title ?? uniq("begivenhed");
  const startsAt = input.startsAt ?? new Date(Date.now() + 7 * 86_400_000);

  const rows = await admin<{ id: number }[]>`
    INSERT INTO events (author_id, title, starts_at, is_private, capacity)
    VALUES (${input.authorId}, ${title}, ${startsAt}, ${input.isPrivate ?? false},
            ${input.capacity ?? null})
    RETURNING id`;
  const id = Number(rows[0]!.id);

  for (const groupId of input.groupIds) {
    await admin`
      INSERT INTO event_groups (event_id, group_id) VALUES (${id}, ${groupId})`;
  }
  return { id, title };
}

export async function seedRsvp(
  eventId: number,
  userId: number,
  status: "going" | "interested" | "not_going" = "going",
): Promise<void> {
  await admin`
    INSERT INTO event_rsvps (event_id, user_id, status)
    VALUES (${eventId}, ${userId}, ${status})`;
}

/**
 * A comment straight into an event's container, bypassing the HTTP layer.
 *
 * `published_at` is stamped for the same reason `factories.createPost` stamps
 * it (OSO-490): a seeded comment is a POSTED comment, and `insertEventPost` —
 * the writer this stands in for — is BORN PUBLISHED. A NULL here would mean
 * "still waiting on a transcode", which is a state a fixture has to ask for
 * deliberately; `test/published-visibility.test.ts` is the one that does.
 */
export async function seedEventComment(input: {
  eventId: number;
  groupId: number;
  authorId: number;
  body: string;
}): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO posts (container_type, container_id, group_id, author_id,
                       body_raw, body_html, published_at)
    VALUES ('event', ${input.eventId}, ${input.groupId}, ${input.authorId},
            ${input.body}, ${`<p>${input.body}</p>`}, now())
    RETURNING id`;
  return Number(rows[0]!.id);
}

export async function seedDocument(input: {
  groupId: number;
  uploadId: number;
  uploadedById: number;
  title: string;
}): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO documents (group_id, upload_id, uploaded_by_id, title)
    VALUES (${input.groupId}, ${input.uploadId}, ${input.uploadedById},
            ${input.title})
    RETURNING id`;
  return Number(rows[0]!.id);
}

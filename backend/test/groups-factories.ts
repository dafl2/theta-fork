import { randomBytes } from "node:crypto";
import { hashToken, mintToken } from "../src/auth/tokens.ts";
import { admin, uniq } from "./factories.ts";

/**
 * Fixtures for the groups domain, on top of the shared `test/factories.ts`.
 *
 * Same rule as the shared file: everything here runs on the ADMIN connection
 * (owner, BYPASSRLS). A fixture must be able to build the secret group and the
 * private post that the code under test then fails to see — seeding through
 * the app role would filter the setup itself, and a test that cannot construct
 * the negative case proves nothing.
 */

/**
 * A signed-in browser, as a cookie header.
 *
 * The session row is written directly rather than by POSTing /session, because
 * that route verifies a password: argon2 by design costs ~100ms, and the
 * groups suite signs in a dozen different actors. The cookie produced here is
 * byte-for-byte what `startSession` sets.
 */
export async function signIn(userId: number): Promise<string> {
  const token = mintToken();
  await admin`
    INSERT INTO sessions (user_id, token_hash, expires_at)
    VALUES (${userId}, ${hashToken(token)}, now() + interval '1 day')`;
  return `_t=${token}`;
}

export async function createUpload(
  overrides: { filename?: string; url?: string } = {},
): Promise<number> {
  const filename = overrides.filename ?? `${uniq("photo")}.jpg`;
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (sha1, original_filename, url, extension, filesize, width, height)
    VALUES (${uniq("sha")}, ${filename}, ${overrides.url ?? `/uploads/${filename}`},
            'jpg', 1234, 800, 600)
    RETURNING id`;
  const id = rows[0]?.id;
  if (id == null) throw new Error("upload insert returned no row");
  return Number(id);
}

/** Everything the group serializer reads that `createGroup` does not set. */
export async function updateGroupRow(
  groupId: number,
  patch: Record<string, string | number | boolean | null>,
): Promise<void> {
  for (const [column, value] of Object.entries(patch)) {
    await admin.unsafe(`UPDATE groups SET ${column} = $1 WHERE id = $2`, [
      value,
      groupId,
    ]);
  }
}

export async function attachUpload(
  postId: number,
  uploadId: number,
  position = 0,
  kind: "image" | "video" | "audio" | "file" = "image",
): Promise<void> {
  await admin`
    INSERT INTO post_attachments (post_id, upload_id, position, kind)
    VALUES (${postId}, ${uploadId}, ${position}, ${kind})`;
}

export async function createModerationFlag(input: {
  postId: number;
  groupId: number;
  flaggedById?: number | null;
  status?: "pending" | "dismissed" | "post_hidden" | "post_deleted";
  reason?: string | null;
}): Promise<number> {
  const rows = await admin<{ id: number }[]>`
    INSERT INTO moderation_flags (post_id, group_id, flagged_by_id, status, reason)
    VALUES (${input.postId}, ${input.groupId}, ${input.flaggedById ?? null},
            ${input.status ?? "pending"}, ${input.reason ?? null})
    RETURNING id`;
  const id = rows[0]?.id;
  if (id == null) throw new Error("flag insert returned no row");
  return Number(id);
}

export async function createDocument(input: {
  groupId: number;
  uploadId: number;
  title?: string;
}): Promise<void> {
  await admin`
    INSERT INTO documents (group_id, upload_id, title)
    VALUES (${input.groupId}, ${input.uploadId}, ${input.title ?? uniq("doc")})`;
}

export async function createCustomEmoji(input: {
  groupId: number;
  uploadId: number;
  shortcode?: string;
}): Promise<void> {
  await admin`
    INSERT INTO custom_emojis (group_id, upload_id, shortcode)
    VALUES (${input.groupId}, ${input.uploadId},
            ${input.shortcode ?? uniq("emo").replace(/[^a-z0-9_-]/g, "").slice(0, 40)})`;
}

/** A pending spam report routed to `groupId`'s admins. */
export async function createDmReport(input: {
  groupId: number;
  reportedUserId: number;
  reportedById: number;
}): Promise<void> {
  const conv = await admin<{ id: number }[]>`
    INSERT INTO conversations DEFAULT VALUES RETURNING id`;
  const conversationId = conv[0]?.id;
  if (conversationId == null) throw new Error("conversation insert returned no row");
  await admin`
    INSERT INTO dm_reports (conversation_id, reported_user_id, reported_by_id, group_id)
    VALUES (${conversationId}, ${input.reportedUserId}, ${input.reportedById},
            ${input.groupId})`;
}

export interface InjectedResponse {
  statusCode: number;
  body: string;
  headers: Record<string, unknown>;
  cookies: { name: string; value: string }[];
  json: <T = unknown>() => T;
}

/**
 * Drive a route the way the browser does.
 *
 * IT USED TO PERFORM A CSRF HANDSHAKE first for anything mutating —
 * `GET /session/csrf.json`, then the request carrying both the `_csrf` cookie
 * and the `X-CSRF-Token` header. Step 4 deleted that endpoint along with the
 * rest of `/theta/*`, and D6 had already replaced the whole scheme on
 * `/api/v1`: a cookie-authenticated mutation carries `X-Theta-Client`, and
 * `Idempotency-Key` where the operation declares one (D13).
 *
 * BOTH HEADERS GO ON EVERY MUTATION, and the key is FRESH per call. A shared
 * key would make `once()` replay the first answer, which is correct behaviour
 * and useless in a test that means to make the same call twice.
 */
export async function api(
  app: { inject: (opts: Record<string, unknown>) => Promise<InjectedResponse> },
  opts: {
    method: "GET" | "POST" | "PUT" | "PATCH" | "DELETE";
    url: string;
    cookie?: string | undefined;
    payload?: unknown;
  },
): Promise<InjectedResponse> {
  const headers: Record<string, string> = {};
  if (opts.cookie) headers.cookie = opts.cookie;

  if (opts.method !== "GET") {
    headers["x-theta-client"] = "theta-test/1.0";
    headers["idempotency-key"] = randomBytes(16).toString("hex");
    // Only when there IS a body: Fastify rejects an empty body that declares a
    // JSON content-type, and several of these routes are bodyless toggles.
    if (opts.payload !== undefined) headers["content-type"] = "application/json";
  }

  return app.inject({
    method: opts.method,
    url: opts.url,
    headers,
    ...(opts.payload !== undefined ? { payload: opts.payload } : {}),
  });
}

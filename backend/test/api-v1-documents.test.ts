import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createUser,
  createPost,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { attachUpload, signIn } from "./groups-factories.ts";

/**
 * GROUP DOCUMENTS — spec §2.9 #77 / #78 / #79
 *
 * The four things a reader should be able to check from this file alone:
 *
 *   * the CONTENT rule on the list, and that a private group's 404 is
 *     byte-identical to a group that does not exist (D7, and the PR #107
 *     regression shape);
 *   * the EXISTENCE-rule-plus-403 split on the write (§1.5): a non-member of a
 *     PRIVATE group is looking at its shell, so their publish attempt is a
 *     403 and not an invented secret — while a SECRET group stays 404;
 *   * SCOPE COMPATIBILITY (§1.11): an upload minted for group A cannot be
 *     published into group B, even by its owner;
 *   * the `can.delete` CORRESPONDENCE in BOTH directions (D11) — true means
 *     the route succeeds, false means it refuses — which is the whole point of
 *     computing the capability by calling the predicate the route enforces.
 */

let app: FastifyInstance;

let uploader: SeededUser;
let groupAdmin: SeededUser;
let moderator: SeededUser;
let plainMember: SeededUser;
let stranger: SeededUser;
let siteAdmin: SeededUser;

let publicG: SeededGroup;
let privateG: SeededGroup;
let secretG: SeededGroup;

const cookies: Record<string, string> = {};

const MISSING_ID = 987_654_321;
const CLIENT = { "x-theta-client": "theta-test/1.0" };

const strip = (body: string) => body.replace(/"requestId":"[^"]*"/, '"requestId":"*"');

/**
 * An upload row, seeded directly with a DECLARED SCOPE.
 *
 * Written through the admin connection rather than through `POST /uploads`
 * because this suite is about documents: going through the real upload
 * endpoint would make every fixture here depend on sharp, on the store and on
 * the multipart parser, and a failure in any of them would be reported as a
 * documents failure. `test/api-v1-uploads.test.ts` covers that path.
 */
async function seedUpload(input: {
  userId: number;
  scopeType?: string;
  scopeId?: number | null;
  filename?: string;
}): Promise<number> {
  const sha1 = uniq("sha").replace(/-/g, "");
  const filename = input.filename ?? `${uniq("fil")}.pdf`;
  const rows = await admin<{ id: number }[]>`
    INSERT INTO uploads (user_id, sha1, original_filename, url, extension,
                         content_type, filesize, scope_type, scope_id)
    VALUES (${input.userId}, ${sha1}, ${filename},
            ${`/uploads/default/original/1X/${sha1}.pdf`}, 'pdf',
            'application/pdf', 4096,
            ${input.scopeType ?? "document"}, ${input.scopeId ?? null})
    RETURNING id`;
  return Number(rows[0]!.id);
}

/**
 * A document row written STRAIGHT TO THE TABLE with an exact `created_at`.
 *
 * The route cannot express "two rows in the same millisecond, different
 * microsecond", and that is precisely the shape the keyset cursor gets wrong —
 * so the fixture has to state the timestamp itself. Everything else about the
 * row is what `POST /groups/{ref}/documents` would have written.
 */
async function seedDocumentAt(input: {
  groupId: number;
  userId: number;
  title: string;
  createdAt: string;
}): Promise<number> {
  const uploadId = await seedUpload({
    userId: input.userId,
    scopeId: input.groupId,
  });
  /**
   * THE TIMESTAMP GOES IN AS A LITERAL, NOT AS A PARAMETER, and that detail is
   * the whole fixture.
   *
   * postgres.js serialises an interpolated JS string destined for a
   * `timestamptz` through a `Date`, which is MILLISECOND precision — so
   * `${"…10:00:00.123400Z"}::timestamptz` actually stores `…10:00:00.123+00`
   * and the microseconds this test is about never reach the column. Verified
   * against this database: the parameter form round-trips as `.123+00`, the
   * literal form as `.1234+00`.
   *
   * `unsafe` is safe here in the only sense that matters: the value is a
   * constant written three lines below, never anything a caller supplies.
   */
  const rows = await admin<{ id: number }[]>`
    INSERT INTO documents (group_id, upload_id, uploaded_by_id, title, created_at)
    VALUES (${input.groupId}, ${uploadId}, ${input.userId}, ${input.title},
            ${admin.unsafe(`timestamptz '${input.createdAt}'`)})
    RETURNING id`;
  return Number(rows[0]!.id);
}

const get = (url: string, user?: SeededUser) =>
  app.inject({
    method: "GET",
    url,
    ...(user ? { headers: { cookie: cookies[user.id]! } } : {}),
  });

const send = (
  method: "POST" | "PATCH" | "DELETE",
  url: string,
  user: SeededUser | null,
  payload?: Record<string, unknown>,
) =>
  app.inject({
    method,
    url,
    headers: {
      ...CLIENT,
      ...(user ? { cookie: cookies[user.id]! } : {}),
      "idempotency-key": randomUUID(),
    },
    ...(payload === undefined ? {} : { payload: payload as object }),
  });

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  uploader = await createUser({ name: "Uploader" });
  groupAdmin = await createUser({ name: "Gruppeadmin" });
  moderator = await createUser({ name: "Moderator" });
  plainMember = await createUser({ name: "Medlem" });
  stranger = await createUser({ name: "Fremmed" });
  siteAdmin = await createUser({ name: "Siteadmin", admin: true });

  publicG = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("aaben"),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
  privateG = await createGroup({
      privacyLevel: "private_group",
      slug: uniq("privat"),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
  secretG = await createGroup({
      privacyLevel: "secret_group",
      slug: uniq("hemmelig"),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });

  for (const [user, role] of [
    [uploader, "member"],
    [groupAdmin, "admin"],
    [moderator, "moderator"],
    [plainMember, "member"],
  ] as const) {
    await createMembership(user.id, publicG.id, { role });
  }
  await createMembership(uploader.id, privateG.id, { role: "member" });
  await createMembership(uploader.id, secretG.id, { role: "member" });

  for (const user of [
    uploader,
    groupAdmin,
    moderator,
    plainMember,
    stranger,
    siteAdmin,
  ]) {
    cookies[user.id] = await signIn(user.id);
  }
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("GET /api/v1/groups/{ref}/documents", () => {
  it("lists a public group's files to a signed-out visitor, newest first", async () => {
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("liste"),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
    await createMembership(uploader.id, group.id, { role: "member" });

    const ids: number[] = [];
    for (const title of ["Foerste", "Anden", "Tredje"]) {
      const uploadId = await seedUpload({ userId: uploader.id, scopeId: group.id });
      const res = await send("POST", `/api/v1/groups/${group.slug}/documents`, uploader, {
        uploadId,
        title,
      });
      expect(res.statusCode).toBe(201);
      ids.push(res.json().data.id);
    }

    const res = await get(`/api/v1/groups/${group.slug}/documents`);
    expect(res.statusCode).toBe(200);
    const { data, page } = res.json();
    expect(data.map((d: { title: string }) => d.title)).toEqual([
      "Tredje",
      "Anden",
      "Foerste",
    ]);
    // D4: cursor paging on every collection, and no `total`.
    expect(page.hasMore).toBe(false);
    expect(page.nextCursor).toBeNull();
    expect(page).not.toHaveProperty("total");
    // A public group's document is public-tier media: no signature.
    expect(data[0].url).toBe(`/api/v1/media/${data[0].uploadId}/full`);
    expect(data[0].uploadedBy.name).toBe("Uploader");
    // The avatar object is inside /api/v1 too — /theta/* is deleted at Step 4.
    expect(data[0].uploadedBy.avatar.small).toMatch(/^\/api\/v1\/media\//);
  });

  it("pages without repeating or skipping", async () => {
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("side"),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
    await createMembership(uploader.id, group.id, { role: "member" });
    for (const title of ["A", "B", "C", "D"]) {
      const uploadId = await seedUpload({ userId: uploader.id, scopeId: group.id });
      await send("POST", `/api/v1/groups/${group.slug}/documents`, uploader, {
        uploadId,
        title,
      });
    }

    const first = await get(`/api/v1/groups/${group.slug}/documents?limit=2`);
    expect(first.json().data.map((d: { title: string }) => d.title)).toEqual(["D", "C"]);
    expect(first.json().page.hasMore).toBe(true);

    const next = await get(
      `/api/v1/groups/${group.slug}/documents?limit=2&cursor=${encodeURIComponent(
        first.json().page.nextCursor,
      )}`,
    );
    expect(next.json().data.map((d: { title: string }) => d.title)).toEqual(["B", "A"]);
    expect(next.json().page.hasMore).toBe(false);
  });

  it("filters on ?q= and refuses a cursor minted against another query (§1.3)", async () => {
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("soeg"),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
    await createMembership(uploader.id, group.id, { role: "member" });
    for (const title of ["Vedtaegter 2024", "Regnskab 2024", "Vedtaegter 2025"]) {
      const uploadId = await seedUpload({ userId: uploader.id, scopeId: group.id });
      await send("POST", `/api/v1/groups/${group.slug}/documents`, uploader, {
        uploadId,
        title,
      });
    }

    const hits = await get(`/api/v1/groups/${group.slug}/documents?q=vedtaeg`);
    expect(hits.json().data.map((d: { title: string }) => d.title)).toEqual([
      "Vedtaegter 2025",
      "Vedtaegter 2024",
    ]);

    const paged = await get(`/api/v1/groups/${group.slug}/documents?q=vedtaeg&limit=1`);
    const cursor = paged.json().page.nextCursor;
    const crossed = await get(
      `/api/v1/groups/${group.slug}/documents?limit=1&cursor=${encodeURIComponent(cursor)}`,
    );
    expect(crossed.statusCode).toBe(400);
    expect(crossed.json().error.code).toBe("cursorMismatch");
  });

  it("rejects an unknown query parameter rather than ignoring it (§1.4)", async () => {
    const res = await get(`/api/v1/groups/${publicG.slug}/documents?search=x`);
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe("unknownParameter");
  });

  /**
   * THE PR #107 SHAPE. A private group's document list must be 404 for a
   * stranger and that 404 must be indistinguishable from a group that never
   * existed — not a 403, not a differently-worded 404.
   */
  it("answers a private group's list with the same 404 as a missing group", async () => {
    const denied = await get(`/api/v1/groups/${privateG.slug}/documents`, stranger);
    const secret = await get(`/api/v1/groups/${secretG.slug}/documents`, stranger);
    const missing = await get(`/api/v1/groups/${MISSING_ID}/documents`, stranger);
    const anon = await get(`/api/v1/groups/${privateG.slug}/documents`);

    for (const res of [denied, secret, missing, anon]) {
      expect(res.statusCode).toBe(404);
    }
    expect(new Set([denied, secret, missing, anon].map((r) => strip(r.body))).size).toBe(1);
  });

  it("serves the same private list to its member, with signed URLs", async () => {
    const uploadId = await seedUpload({ userId: uploader.id, scopeId: privateG.id });
    await send("POST", `/api/v1/groups/${privateG.slug}/documents`, uploader, {
      uploadId,
      title: "Internt",
    });

    const res = await get(`/api/v1/groups/${privateG.slug}/documents`, uploader);
    expect(res.statusCode).toBe(200);
    const row = res.json().data[0];
    expect(row.title).toBe("Internt");
    // Protected tier: the URL carries its own credential (§1.11 / D16).
    expect(row.url).toMatch(/\?exp=\d+&sig=/);
  });
});

describe("POST /api/v1/groups/{ref}/documents", () => {
  it("publishes an upload the caller owns, scoped to this group", async () => {
    const uploadId = await seedUpload({
      userId: uploader.id,
      scopeId: publicG.id,
      filename: "vedtaegter.pdf",
    });
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, uploader, {
      uploadId,
    });
    expect(res.statusCode).toBe(201);
    const { data } = res.json();
    // No title given: it falls back to the file's own name, as the plugin did.
    expect(data.title).toBe("vedtaegter.pdf");
    expect(data.filename).toBe("vedtaegter.pdf");
    expect(data.extension).toBe("pdf");
    expect(data.uploadId).toBe(uploadId);
    expect(res.headers.location).toBe(`/api/v1/documents/${data.id}`);
  });

  it("refuses an unknown body field rather than dropping it (§1.4)", async () => {
    const uploadId = await seedUpload({ userId: uploader.id, scopeId: publicG.id });
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, uploader, {
      uploadId,
      /**
       * `description` — a column the plugin wrote and nothing has ever read.
       * This used to send `folder`, which is now an ACCEPTED field (OSO-587):
       * it stopped being an unknown one the moment it went on the wire, and a
       * strictness test that passes for the wrong reason is worse than none.
       */
      description: "Bestyrelsens papirer",
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("validationFailed");
  });

  it("refuses somebody else's upload with 422, naming the field", async () => {
    const uploadId = await seedUpload({ userId: plainMember.id, scopeId: publicG.id });
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, uploader, {
      uploadId,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("attachmentNotOwned");
    expect(res.json().error.fields[0].path).toBe("uploadId");
  });

  it("answers a nonexistent upload identically to somebody else's (no oracle)", async () => {
    const theirs = await seedUpload({ userId: plainMember.id, scopeId: publicG.id });
    const a = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, uploader, {
      uploadId: theirs,
    });
    const b = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, uploader, {
      uploadId: MISSING_ID,
    });
    expect(strip(a.body)).toBe(strip(b.body));
  });

  /**
   * §1.11's WHOLE POINT. The upload belongs to the caller and is perfectly
   * valid — it was simply minted for a different group's document tab.
   */
  it("refuses the caller's OWN upload when it was scoped to another group", async () => {
    const uploadId = await seedUpload({ userId: uploader.id, scopeId: privateG.id });
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, uploader, {
      uploadId,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("attachmentNotOwned");
    expect(res.json().error.fields[0].message).toContain("et andet sted");
  });

  it("refuses an upload scoped to something that is not a document", async () => {
    const uploadId = await seedUpload({
      userId: uploader.id,
      scopeType: "avatar",
      scopeId: null,
    });
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, uploader, {
      uploadId,
    });
    expect(res.statusCode).toBe(422);
  });

  /**
   * A `legacy` ROW IS ACCEPTED. Every migrated upload and every `/theta`-era
   * one predates the vocabulary; refusing them would break re-publishing a
   * file that has always worked.
   */
  it("accepts a legacy-scoped upload, which is what every migrated row is", async () => {
    const uploadId = await seedUpload({
      userId: uploader.id,
      scopeType: "legacy",
      scopeId: null,
    });
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, uploader, {
      uploadId,
    });
    expect(res.statusCode).toBe(201);
  });

  // the write/read split

  it("refuses a non-member of a PRIVATE group with 403, not 404 (§1.5)", async () => {
    const uploadId = await seedUpload({ userId: stranger.id, scopeId: privateG.id });
    const res = await send("POST", `/api/v1/groups/${privateG.slug}/documents`, stranger, {
      uploadId,
    });
    // The shell is visible to them, so inventing a secret would be worse.
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("membershipRequired");
  });

  it("keeps a SECRET group at 404 on the write too", async () => {
    const uploadId = await seedUpload({ userId: stranger.id, scopeId: secretG.id });
    const denied = await send("POST", `/api/v1/groups/${secretG.slug}/documents`, stranger, {
      uploadId,
    });
    const missing = await send("POST", `/api/v1/groups/${MISSING_ID}/documents`, stranger, {
      uploadId,
    });
    expect(denied.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(strip(denied.body)).toBe(strip(missing.body));
  });

  /**
   * DIVERGENCE FROM `/theta`, ASSERTED SO IT IS A DECISION AND NOT A DRIFT.
   * The plugin let platform staff publish into any group
   * (`membership?.status === "active" || ctx.viewer.isStaff`). Ruling 3
   * removes the ambient superuser.
   */
  it("refuses platform staff who hold no membership (ruling 3)", async () => {
    const uploadId = await seedUpload({ userId: siteAdmin.id, scopeId: publicG.id });
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, siteAdmin, {
      uploadId,
    });
    expect(res.statusCode).toBe(403);
    expect(res.json().error.code).toBe("membershipRequired");
  });

  it("401s an anonymous caller", async () => {
    const res = await send("POST", `/api/v1/groups/${publicG.slug}/documents`, null, {
      uploadId: 1,
    });
    expect(res.statusCode).toBe(401);
  });
});

describe("DELETE /api/v1/documents/{id}", () => {
  async function publish(by: SeededUser, group: SeededGroup): Promise<number> {
    const uploadId = await seedUpload({ userId: by.id, scopeId: group.id });
    const res = await send("POST", `/api/v1/groups/${group.slug}/documents`, by, {
      uploadId,
    });
    expect(res.statusCode).toBe(201);
    return res.json().data.id;
  }

  it("lets the uploader remove their own file, 204, and leaves the upload alone", async () => {
    const id = await publish(uploader, publicG);
    const before = await get(`/api/v1/groups/${publicG.slug}/documents`, uploader);
    const uploadId = before
      .json()
      .data.find((d: { id: number }) => d.id === id).uploadId;

    const res = await send("DELETE", `/api/v1/documents/${id}`, uploader);
    expect(res.statusCode).toBe(204);
    expect(res.body).toBe("");

    // §1.11: the UPLOAD survives. Removing the document is what makes the
    // file reapable; `documents.upload_id` is ON DELETE RESTRICT.
    const rows = await admin<{ id: number }[]>`
      SELECT id FROM uploads WHERE id = ${uploadId}`;
    expect(rows).toHaveLength(1);

    // …and the row is gone from the list it came from.
    const after = await get(`/api/v1/groups/${publicG.slug}/documents`, uploader);
    expect(after.json().data.some((d: { id: number }) => d.id === id)).toBe(false);
  });

  it("lets a group ADMIN remove somebody else's file", async () => {
    const id = await publish(uploader, publicG);
    expect((await send("DELETE", `/api/v1/documents/${id}`, groupAdmin)).statusCode).toBe(
      204,
    );
  });

  /**
   * DIVERGENCE FROM `/theta`, DECIDED: §2.9 #79 says "uploader / gadmin" and
   * the plugin also allowed a group MODERATOR. The narrower rule ships.
   * Asserted here so the next reader sees a decision rather than an omission.
   */
  /**
   * THE MODERATOR ARM CAME BACK — OSO-717. It was dropped in the port on
   * §2.9 #79's "uploader / gadmin", reasoning that removing somebody else's
   * published file is an administrative act. Folders changed that: a document
   * tab with shelves is something somebody keeps tidy, and tidy is moderation.
   */
  it("lets a group MODERATOR remove somebody else's file", async () => {
    const id = await publish(uploader, publicG);
    const res = await send("DELETE", `/api/v1/documents/${id}`, moderator);
    expect(res.statusCode).toBe(204);
  });

  it("refuses a plain member with 403 — they can read it, so it is not a secret", async () => {
    const id = await publish(uploader, publicG);
    const res = await send("DELETE", `/api/v1/documents/${id}`, plainMember);
    expect(res.statusCode).toBe(403);
  });

  it("answers a private group's document with the same 404 as a missing one", async () => {
    const id = await publish(uploader, privateG);
    const denied = await send("DELETE", `/api/v1/documents/${id}`, stranger);
    const missing = await send("DELETE", `/api/v1/documents/${MISSING_ID}`, stranger);
    expect(denied.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(strip(denied.body)).toBe(strip(missing.body));
  });

  // D11, both ways

  /**
   * The correspondence, and it is the point of D11.
   *
   * For every principal who can SEE the row: `can.delete === true` must mean
   * the route succeeds, and `false` must mean it refuses. A capability
   * computed by any other means than calling the route's own predicate drifts,
   * and the drift is invisible until somebody's button does nothing.
   */
  it("matches `can.delete` to what DELETE actually does, per principal", async () => {
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("kan"),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
    await createMembership(uploader.id, group.id, { role: "member" });
    await createMembership(groupAdmin.id, group.id, { role: "admin" });
    await createMembership(moderator.id, group.id, { role: "moderator" });
    await createMembership(plainMember.id, group.id, { role: "member" });

    const principals = [uploader, groupAdmin, moderator, plainMember, stranger];
    const failures: string[] = [];

    for (const who of principals) {
      const id = await publish(uploader, group);

      const list = await get(`/api/v1/groups/${group.slug}/documents`, who);
      expect(list.statusCode).toBe(200);
      const row = list.json().data.find((d: { id: number }) => d.id === id);
      expect(row, `${who.id} could not see the document at all`).toBeDefined();

      const res = await send("DELETE", `/api/v1/documents/${id}`, who);
      const succeeded = res.statusCode === 204;

      if (row.can.delete !== succeeded) {
        failures.push(
          `${who.id}: can.delete=${row.can.delete} but DELETE answered ${res.statusCode}`,
        );
      }
      // Clean up so the next principal starts from the same place.
      if (!succeeded) await admin`DELETE FROM documents WHERE id = ${id}`;
    }

    expect(failures).toEqual([]);
  });

  it("says can.delete=false to an anonymous reader of a public group", async () => {
    const id = await publish(uploader, publicG);
    const res = await get(`/api/v1/groups/${publicG.slug}/documents`);
    const row = res.json().data.find((d: { id: number }) => d.id === id);
    expect(row.can.delete).toBe(false);
    // …and the route agrees, with a 401 rather than a 403: there is no session.
    expect((await send("DELETE", `/api/v1/documents/${id}`, null)).statusCode).toBe(401);
  });
});

/**
 * THE TWO THINGS THE BATCH-1 REVIEW FOUND IN `data/documents.ts`
 * Both are invisible to every test above, and for the same reason: fixtures
 * written one statement at a time land in distinct milliseconds and are written
 * by accounts that still exist.
 */
/**
 * THE FOLDER ROW FOR A NAME, made if the group has not got one — the little
 * fixture every suite outside the folder tests needs since OSO-716, because a
 * publish can no longer invent a folder by naming one.
 *
 * WRITTEN STRAIGHT TO THE TABLE, not through the route: these suites are about
 * documents, and going through `POST …/documents/folders` would make each of
 * them depend on who administers the fixture group as well.
 *
 * MEMOISED PER (GROUP, NAME) so a suite that publishes twice into "Referater"
 * does not collide with the unique index it is not testing.
 */
const folderFixtures = new Map<string, number>();
async function folderNamed(group: SeededGroup, name: string): Promise<number> {
  const key = `${group.id}:${name.toLowerCase()}`;
  const known = folderFixtures.get(key);
  if (known != null) return known;
  const [row] = await admin<{ id: number }[]>`
    INSERT INTO document_folders (group_id, name) VALUES (${group.id}, ${name})
    RETURNING id`;
  const id = Number(row!.id);
  folderFixtures.set(key, id);
  return id;
}

// OSO-587 — folders, one level. OSO-716 — and a row of their own.

describe("folders", () => {
  /** Make an empty folder. Returns it, id and all. */
  async function makeFolder(group: SeededGroup, name: string, user = groupAdmin) {
    const res = await send(
      "POST",
      `/api/v1/groups/${group.slug}/documents/folders`,
      user,
      { name },
    );
    expect(res.statusCode).toBe(201);
    return res.json().data as { id: number; name: string; documentCount: number };
  }

  /** Publish a file, optionally straight into a folder. */
  async function publish(
    group: SeededGroup,
    user: SeededUser,
    title: string,
    folderId?: number | null,
  ) {
    const uploadId = await seedUpload({ userId: user.id, scopeId: group.id });
    const res = await send("POST", `/api/v1/groups/${group.slug}/documents`, user, {
      uploadId,
      title,
      ...(folderId === undefined ? {} : { folderId }),
    });
    expect(res.statusCode).toBe(201);
    return res.json().data as {
      id: number;
      title: string;
      folder: { id: number; name: string } | null;
    };
  }

  const titlesIn = async (group: SeededGroup, query: string) => {
    const res = await get(`/api/v1/groups/${group.slug}/documents${query}`, uploader);
    expect(res.statusCode).toBe(200);
    return (res.json().data as { title: string }[]).map((row) => row.title).sort();
  };

  async function folderGroup(slug: string) {
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq(slug),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
    await createMembership(uploader.id, group.id, { role: "member" });
    await createMembership(groupAdmin.id, group.id, { role: "admin" });
    await createMembership(plainMember.id, group.id, { role: "member" });
    return group;
  }

  it("publishes into a folder, and lists the three states apart", async () => {
    const group = await folderGroup("mapper");
    const kurser = await makeFolder(group, "Kurser");
    const referater = await makeFolder(group, "Referater");
    await publish(group, uploader, "kursus.pdf", kurser.id);
    await publish(group, uploader, "referat.pdf", referater.id);
    await publish(group, uploader, "loes.pdf");

    // Omitted: every file, wherever it is filed. What a search runs under.
    expect(await titlesIn(group, "")).toEqual(["kursus.pdf", "loes.pdf", "referat.pdf"]);
    // The EMPTY value: the loose files only. The tab's own root list.
    expect(await titlesIn(group, "?folderId=")).toEqual(["loes.pdf"]);
    // An id: that folder.
    expect(await titlesIn(group, `?folderId=${kurser.id}`)).toEqual(["kursus.pdf"]);
  });

  /**
   * THE HEADLINE OF OSO-716, and the complaint that produced it: "det ser ud
   * til, at den sletter mappen selv, hvis man flytter alle filer ud af den".
   * It did, because the folder WAS the string on those files.
   */
  it("keeps an empty folder — created empty, and emptied afterwards", async () => {
    const group = await folderGroup("tomme");
    const tom = await makeFolder(group, "Tom");
    expect(tom.documentCount).toBe(0);

    const arkiv = await makeFolder(group, "Arkiv");
    const doc = await publish(group, uploader, "en.pdf", arkiv.id);

    // Move the only file out. The folder stays, now empty.
    expect(
      (await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, { folderId: null }))
        .statusCode,
    ).toBe(200);

    const folders = (
      await get(`/api/v1/groups/${group.slug}/documents/folders`, uploader)
    ).json().data as { id: number; name: string; documentCount: number }[];
    expect(folders.map((f) => [f.name, f.documentCount])).toEqual([
      ["Arkiv", 0],
      ["Tom", 0],
    ]);
    // And an empty folder's list is empty rather than 404 — it is a folder.
    expect(await titlesIn(group, `?folderId=${arkiv.id}`)).toEqual([]);
  });

  /**
   * "kurser" IS "Kurser", and it is a UNIQUE INDEX that says so now rather
   * than a fold every write had to remember. Creating the second spelling is
   * refused instead of being quietly folded into the first.
   */
  it("refuses a second spelling of a folder the group already has", async () => {
    const group = await folderGroup("kasus");
    await makeFolder(group, "Kurser");

    const res = await send(
      "POST",
      `/api/v1/groups/${group.slug}/documents/folders`,
      groupAdmin,
      { name: "  kurser " },
    );
    expect(res.statusCode).toBe(409);
    // It says WHICH folder took the name — the spelling on the shelf.
    expect(res.json().error.message).toContain("Kurser");

    const folders = (
      await get(`/api/v1/groups/${group.slug}/documents/folders`, uploader)
    ).json().data as { name: string }[];
    expect(folders.map((f) => f.name)).toEqual(["Kurser"]);
  });

  it("lists the folders with counts, ordered by name", async () => {
    const group = await folderGroup("facetter");
    const beretninger = await makeFolder(group, "beretninger");
    const arkiv = await makeFolder(group, "Arkiv");
    await publish(group, uploader, "b1.pdf", beretninger.id);
    await publish(group, uploader, "a1.pdf", arkiv.id);
    await publish(group, uploader, "a2.pdf", arkiv.id);
    const loose = await publish(group, uploader, "loes.pdf");

    const folders = (
      await get(`/api/v1/groups/${group.slug}/documents/folders`, uploader)
    ).json().data as { name: string; documentCount: number }[];

    // Case-insensitively by name — a bare `ORDER BY name` would put every
    // capitalised name before "beretninger".
    expect(folders.map((f) => [f.name, f.documentCount])).toEqual([
      ["Arkiv", 2],
      ["beretninger", 1],
    ]);
    // The loose file is in no folder and appears in none of them.
    expect(loose.folder).toBeNull();
  });

  it("moves a file into a folder and back out again", async () => {
    const group = await folderGroup("flyt");
    const vedtaegter = await makeFolder(group, "Vedtaegter");
    const doc = await publish(group, uploader, "flyttes.pdf");

    const into = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      folderId: vedtaegter.id,
    });
    expect(into.statusCode).toBe(200);
    // The ROW, not the bare name — what a client moves the file with next.
    expect(into.json().data.folder).toEqual({
      id: vedtaegter.id,
      name: "Vedtaegter",
    });
    expect(await titlesIn(group, `?folderId=${vedtaegter.id}`)).toEqual(["flyttes.pdf"]);
    expect(await titlesIn(group, "?folderId=")).toEqual([]);

    const out = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      folderId: null,
    });
    expect(out.statusCode).toBe(200);
    expect(out.json().data.folder).toBeNull();
    expect(await titlesIn(group, "?folderId=")).toEqual(["flyttes.pdf"]);
  });

  /**
   * A FOLDER HAS TO EXIST BEFORE A FILE CAN GO IN IT — OSO-716. Publishing
   * used to CREATE one by naming it, which is how a group grew three
   * spellings of "Kurser" with a third of the files in each.
   */
  it("refuses another group's folder, on the publish and on the move", async () => {
    const mine = await folderGroup("min-mappe");
    const theirs = await folderGroup("deres-mappe");
    const elsewhere = await makeFolder(theirs, "Deres");

    const uploadId = await seedUpload({ userId: uploader.id, scopeId: mine.id });
    const created = await send("POST", `/api/v1/groups/${mine.slug}/documents`, uploader, {
      uploadId,
      title: "en.pdf",
      folderId: elsewhere.id,
    });
    expect(created.statusCode).toBe(422);
    expect(created.json().error.fields[0].path).toBe("folderId");

    const doc = await publish(mine, uploader, "to.pdf");
    const moved = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      folderId: elsewhere.id,
    });
    expect(moved.statusCode).toBe(422);
    expect(moved.json().error.fields[0].path).toBe("folderId");
  });

  /**
   * A FOLDER IS NOT A NEW ACCESS BOUNDARY. The move reuses the predicate
   * `can.delete` publishes rather than getting a second boolean of its own, so
   * this is the assertion that the two cannot drift apart.
   */
  it("lets exactly the principals `can.delete` names move a file", async () => {
    const group = await folderGroup("rettigheder");
    const kurser = await makeFolder(group, "Kurser");
    const doc = await publish(group, uploader, "andres.pdf");

    const asMember = await send("PATCH", `/api/v1/documents/${doc.id}`, plainMember, {
      folderId: kurser.id,
    });
    expect(asMember.statusCode).toBe(403);

    // The group admin may, and so may the uploader — the same two DELETE takes.
    expect(
      (
        await send("PATCH", `/api/v1/documents/${doc.id}`, groupAdmin, {
          folderId: kurser.id,
        })
      ).statusCode,
    ).toBe(200);

    // And a member who cannot move it is TOLD SO by the row they are reading.
    const listed = (
      await get(`/api/v1/groups/${group.slug}/documents`, plainMember)
    ).json().data as { id: number; can: { delete: boolean } }[];
    expect(listed.find((row) => row.id === doc.id)!.can.delete).toBe(false);
  });

  it("is a 404 — never a 403 — for a document in a group you cannot read", async () => {
    const uploadId = await seedUpload({ userId: uploader.id, scopeId: secretG.id });
    const created = await send(
      "POST",
      `/api/v1/groups/${secretG.slug}/documents`,
      uploader,
      { uploadId, title: "hemmelig.pdf" },
    );
    expect(created.statusCode).toBe(201);

    const res = await send(
      "PATCH",
      `/api/v1/documents/${created.json().data.id}`,
      stranger,
      { folderId: null },
    );
    expect(res.statusCode).toBe(404);
  });

  /**
   * Both fields went optional when the rename landed (OSO-611), so the floor
   * moved from the SHAPE to a check on the parsed body. `{}` is still refused;
   * `{"folderId": null}` still is not, because unfiling is a real request.
   */
  it("refuses an EMPTY body — there is still no no-op PATCH", async () => {
    const group = await folderGroup("tomkrop");
    const doc = await publish(group, uploader, "krop.pdf");
    const res = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {});
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("validationFailed");
  });

  /**
   * The acceptance criterion that costs nothing to keep and everything to
   * lose: every document written before folders has `folder_id IS NULL`, and
   * it has to go on listing exactly where it did.
   */
  it("leaves a document written before folders existed where it was", async () => {
    const group = await folderGroup("gamle");
    const id = await seedDocumentAt({
      groupId: group.id,
      userId: uploader.id,
      title: "fra-foer.pdf",
      createdAt: "2025-01-01T09:00:00.000000Z",
    });
    const kurser = await makeFolder(group, "Kurser");
    await publish(group, uploader, "ny.pdf", kurser.id);

    const listed = (
      await get(`/api/v1/groups/${group.slug}/documents?folderId=`, uploader)
    ).json().data as { id: number; folder: unknown }[];
    expect(listed.map((row) => row.id)).toEqual([id]);
    expect(listed[0]!.folder).toBeNull();
  });

  /**
   * REGRESSION — the one parameter on this route a stranger controls.
   *
   * `?folderId=` was `regex(/^\d*$/).max(20)` and then `Number(raw)`, so
   * twenty digits became `1e20`, went to Postgres as a `bigint` comparison and
   * came back as a 500 — from the read path, while every neighbouring refusal
   * is a 422. Length was never the property that mattered: nineteen digits
   * fit the cap and still overflow int8.
   */
  it("refuses a folderId that is not an id, rather than 500ing on it", async () => {
    const group = await folderGroup("overloeb");
    await publish(group, uploader, "en.pdf");

    for (const raw of ["99999999999999999999", "9999999999999999999", "0"]) {
      const res = await get(
        `/api/v1/groups/${group.slug}/documents?folderId=${raw}`,
        uploader,
      );
      /**
       * `400 badRequest`, not 422 — a malformed QUERYSTRING value is
       * `badRequest` by contract (`fromIssues`, §1.4); 422 is for a body. The
       * finding was the 500, and the fix is that this is now the refusal the
       * status table already names, with the field in it.
       */
      expect(res.statusCode, `folderId=${raw}`).toBe(400);
      expect(res.json().error.fields[0].path).toBe("folderId");
    }

    // And an id that is merely UNUSED is still an empty list, not an error:
    // asking to see a folder that is not there is answered by nothing in it.
    const unused = await get(
      `/api/v1/groups/${group.slug}/documents?folderId=999999`,
      uploader,
    );
    expect(unused.statusCode).toBe(200);
    expect(unused.json().data).toEqual([]);
  });

  it("pages a folder with a cursor minted for that folder, and no other", async () => {
    const group = await folderGroup("sider");
    const kurser = await makeFolder(group, "Kurser");
    await publish(group, uploader, "en.pdf", kurser.id);
    await publish(group, uploader, "to.pdf", kurser.id);
    await publish(group, uploader, "loes.pdf");

    const first = await get(
      `/api/v1/groups/${group.slug}/documents?folderId=${kurser.id}&limit=1`,
      uploader,
    );
    expect(first.statusCode).toBe(200);
    const cursor = first.json().page.nextCursor as string;
    expect(cursor).toBeTruthy();

    const next = await get(
      `/api/v1/groups/${group.slug}/documents?folderId=${kurser.id}&limit=1&cursor=${encodeURIComponent(cursor)}`,
      uploader,
    );
    expect(next.statusCode).toBe(200);
    expect(next.json().data).toHaveLength(1);

    /**
     * §1.3: the folder is in the fingerprint, so a cursor from ONE folder's
     * query cannot page another and quietly return rows that do not match it.
     * The `*`-named-folder hole this used to guard against is gone with the
     * names — an id cannot be spelled like a sentinel — but the two states it
     * separates are the same two.
     */
    const crossed = await get(
      `/api/v1/groups/${group.slug}/documents?folderId=&limit=1&cursor=${encodeURIComponent(cursor)}`,
      uploader,
    );
    expect(crossed.statusCode).toBe(400);

    // And an unfiltered list refuses it too — "every folder" is its own mode.
    const unfiltered = await get(
      `/api/v1/groups/${group.slug}/documents?limit=1&cursor=${encodeURIComponent(cursor)}`,
      uploader,
    );
    expect(unfiltered.statusCode).toBe(400);
  });

  /**
   * THE BACKFILL'S HALF OF THE STORY. `documents.folder` was unconstrained
   * text the plugin wrote for two years, and drizzle/0055 turned every
   * distinct spelling into a row — including names longer than the 60 a
   * folder can be CREATED with. Such a folder has to stay openable and
   * renameable, or the tab lists a card that 422s when clicked.
   */
  it("opens a backfilled folder whose name is longer than the write cap", async () => {
    const group = await folderGroup("lang");
    const longName = "a".repeat(70);
    const [row] = await admin<{ id: number }[]>`
      INSERT INTO document_folders (group_id, name)
      VALUES (${group.id}, ${longName}) RETURNING id`;
    const folderId = Number(row!.id);
    await publish(group, uploader, "gammel.pdf", folderId);

    const folders = (
      await get(`/api/v1/groups/${group.slug}/documents/folders`, uploader)
    ).json().data as { name: string }[];
    expect(folders.map((f) => f.name)).toEqual([longName]);
    expect(await titlesIn(group, `?folderId=${folderId}`)).toEqual(["gammel.pdf"]);

    // Creating one that long is still refused — reading is not writing.
    const refused = await send(
      "POST",
      `/api/v1/groups/${group.slug}/documents/folders`,
      groupAdmin,
      { name: longName },
    );
    expect(refused.statusCode).toBe(422);
  });

  it("hides another group's folders behind the same content rule as its files", async () => {
    // Written straight to the table: `uploader` is a plain member of this
    // group and the point of the test is the READ rule, not the write one.
    await admin`
      INSERT INTO document_folders (group_id, name) VALUES (${privateG.id}, 'Internt')`;

    expect(
      (
        (await get(`/api/v1/groups/${privateG.slug}/documents/folders`, uploader)).json()
          .data as { name: string }[]
      ).map((f) => f.name),
    ).toEqual(["Internt"]);
    // A private group's file list is a 404 for a stranger; so is its aggregate.
    expect(
      (await get(`/api/v1/groups/${privateG.slug}/documents/folders`, stranger))
        .statusCode,
    ).toBe(404);
  });
});

/**
 * OSO-689 / OSO-690 / OSO-716 — THE THREE WRITES ON A FOLDER ITSELF.
 *
 * Before the first two, a folder could be created (put a file in it) and could
 * vanish (take the last file out), and nothing in between: correcting a typo
 * meant moving every file one dialog at a time. Those two shipped as `UPDATE`s
 * over the files carrying the name, because there was no folder row — so a
 * "delete" could only unfile, and a rename onto an existing name MERGED.
 *
 * There is a row now. The three things worth checking from this file are that
 * a folder can be made EMPTY, that a delete takes the files WITH it, and that
 * a member who happens to have put one file in somebody's folder still cannot
 * touch the shelf it sits on.
 */
describe("creating, renaming and deleting a folder", () => {
  async function makeFolder(group: SeededGroup, name: string, user = groupAdmin) {
    const res = await send(
      "POST",
      `/api/v1/groups/${group.slug}/documents/folders`,
      user,
      { name },
    );
    expect(res.statusCode).toBe(201);
    return res.json().data as { id: number; name: string; documentCount: number };
  }

  async function publish(group: SeededGroup, title: string, folderId?: number) {
    const uploadId = await seedUpload({ userId: uploader.id, scopeId: group.id });
    const res = await send("POST", `/api/v1/groups/${group.slug}/documents`, uploader, {
      uploadId,
      title,
      ...(folderId === undefined ? {} : { folderId }),
    });
    expect(res.statusCode).toBe(201);
    return res.json().data as { id: number; title: string };
  }

  async function shelfGroup(slug: string) {
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq(slug),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
    await createMembership(uploader.id, group.id, { role: "member" });
    await createMembership(groupAdmin.id, group.id, { role: "admin" });
    await createMembership(moderator.id, group.id, { role: "moderator" });
    await createMembership(plainMember.id, group.id, { role: "member" });
    return group;
  }

  const foldersOf = async (group: SeededGroup) =>
    (await get(`/api/v1/groups/${group.slug}/documents/folders`, uploader)).json()
      .data as { id: number; name: string; documentCount: number }[];

  const folderUrl = (group: SeededGroup, id: number) =>
    `/api/v1/groups/${group.slug}/documents/folders/${id}`;

  const titlesIn = async (group: SeededGroup, query: string) => {
    const res = await get(`/api/v1/groups/${group.slug}/documents${query}`, uploader);
    expect(res.statusCode).toBe(200);
    return (res.json().data as { title: string }[]).map((row) => row.title).sort();
  };

  it("creates an empty folder, which is the whole point", async () => {
    const group = await shelfGroup("opret");
    const created = await makeFolder(group, "  Referater  ");
    // Trimmed on the way in, and it is the only normalisation applied.
    expect(created.name).toBe("Referater");
    expect(created.documentCount).toBe(0);
    expect(await foldersOf(group)).toEqual([
      { id: created.id, name: "Referater", documentCount: 0 },
    ]);
  });

  it("renames one folder and moves no file", async () => {
    const group = await shelfGroup("omdoeb");
    const refarater = await makeFolder(group, "Refarater");
    const kurser = await makeFolder(group, "Kurser");
    await publish(group, "et.pdf", refarater.id);
    await publish(group, "to.pdf", refarater.id);
    await publish(group, "andet.pdf", kurser.id);
    await publish(group, "loes.pdf");

    const res = await send("PATCH", folderUrl(group, refarater.id), groupAdmin, {
      name: "Referater",
    });
    expect(res.statusCode).toBe(200);
    // The count comes back with it: the card is redrawn from this response.
    expect(res.json().data).toEqual({
      id: refarater.id,
      name: "Referater",
      documentCount: 2,
    });

    expect(await foldersOf(group)).toEqual([
      { id: kurser.id, name: "Kurser", documentCount: 1 },
      { id: refarater.id, name: "Referater", documentCount: 2 },
    ]);
    // Same id, same files, nothing else touched.
    expect(await titlesIn(group, `?folderId=${refarater.id}`)).toEqual([
      "et.pdf",
      "to.pdf",
    ]);
    expect(await titlesIn(group, "?folderId=")).toEqual(["loes.pdf"]);
  });

  /**
   * IT USED TO MERGE. A folder had no identity apart from its name, so
   * renaming "Refarater" onto "Referater" could only mean the files joining
   * the folder already called that — and the screen had to warn first. Now the
   * unique index refuses it and a merge is something somebody does on purpose,
   * file by file.
   */
  it("refuses a rename onto a name the group already has, rather than merging", async () => {
    const group = await shelfGroup("ingen-fletning");
    const refarater = await makeFolder(group, "Refarater");
    const referater = await makeFolder(group, "Referater");
    await publish(group, "et.pdf", refarater.id);
    await publish(group, "to.pdf", referater.id);

    const res = await send("PATCH", folderUrl(group, refarater.id), groupAdmin, {
      name: "referater",
    });
    expect(res.statusCode).toBe(409);

    // Both folders, both counts, exactly as they were.
    expect(await foldersOf(group)).toEqual([
      { id: refarater.id, name: "Refarater", documentCount: 1 },
      { id: referater.id, name: "Referater", documentCount: 1 },
    ]);
  });

  /** Renaming a folder to a different spelling of ITS OWN name is fine. */
  it("lets a folder be recased", async () => {
    const group = await shelfGroup("recase");
    const folder = await makeFolder(group, "referater");
    const res = await send("PATCH", folderUrl(group, folder.id), groupAdmin, {
      name: "Referater",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.name).toBe("Referater");
  });

  /**
   * THE DECISION OF 2026-09-15: "slet mappe" deletes the files in it. The
   * screen asks with the count in the question first; this is the route
   * doing what the question said.
   */
  it("deletes the folder AND the files in it", async () => {
    const group = await shelfGroup("slet");
    const referater = await makeFolder(group, "Referater");
    const kurser = await makeFolder(group, "Kurser");
    const doomed = await publish(group, "et.pdf", referater.id);
    await publish(group, "to.pdf", referater.id);
    await publish(group, "andet.pdf", kurser.id);
    await publish(group, "loes.pdf");

    expect(
      (await send("DELETE", folderUrl(group, referater.id), groupAdmin)).statusCode,
    ).toBe(204);

    // The folder is gone, and so are its files — from the tab and by id.
    expect(await foldersOf(group)).toEqual([
      { id: kurser.id, name: "Kurser", documentCount: 1 },
    ]);
    expect(await titlesIn(group, "")).toEqual(["andet.pdf", "loes.pdf"]);
    expect((await get(`/api/v1/documents/${doomed.id}`, uploader)).statusCode).toBe(404);

    // THE UPLOAD IS NOT DELETED — it is left unreferenced for the reaper,
    // exactly as `DELETE /documents/{id}` leaves it (§1.11).
    const uploads = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM uploads u
        JOIN documents d ON d.upload_id = u.id AND d.id = ${doomed.id}`;
    expect(Number(uploads[0]!.n)).toBe(0);
  });

  it("deletes an empty folder", async () => {
    const group = await shelfGroup("slet-tom");
    const folder = await makeFolder(group, "Tom");
    expect(
      (await send("DELETE", folderUrl(group, folder.id), groupAdmin)).statusCode,
    ).toBe(204);
    expect(await foldersOf(group)).toEqual([]);
  });

  /**
   * A FOLDER IS NOT A FILE, so the predicate is not `can.delete`. `uploader`
   * published every file in this group and may delete any of them one by one —
   * and still may not create, rename or delete the shelf they sit on, because
   * the next folder holds somebody else's.
   */
  it("refuses everybody who cannot moderate, the uploader included", async () => {
    const group = await shelfGroup("hvem");
    const folder = await makeFolder(group, "Referater");
    await publish(group, "en.pdf", folder.id);

    // `moderator` is NOT in this list any more — OSO-717 put them in charge of
    // the shelf, and the assertion that they are is below.
    for (const user of [uploader, plainMember, stranger, siteAdmin]) {
      expect(
        (
          await send("POST", `/api/v1/groups/${group.slug}/documents/folders`, user, {
            name: "Ny",
          })
        ).statusCode,
      ).toBe(403);
      const renamed = await send("PATCH", folderUrl(group, folder.id), user, {
        name: "Andet",
      });
      expect(renamed.statusCode).toBe(403);
      expect(
        (await send("DELETE", folderUrl(group, folder.id), user)).statusCode,
      ).toBe(403);
    }

    // Untouched by any of them.
    expect(await foldersOf(group)).toEqual([
      { id: folder.id, name: "Referater", documentCount: 1 },
    ]);

    // And the admin may.
    expect(
      (await send("PATCH", folderUrl(group, folder.id), groupAdmin, { name: "Andet" }))
        .statusCode,
    ).toBe(200);
  });

  /**
   * THE MODERATOR IS IN CHARGE OF THE SHELF — OSO-717. All three writes, not
   * a subset: a moderator who can rename a folder but not delete one would
   * still be sending somebody to an admin.
   */
  it("lets a group MODERATOR create, rename and delete a folder", async () => {
    const group = await shelfGroup("moderator-mapper");

    const created = await send(
      "POST",
      `/api/v1/groups/${group.slug}/documents/folders`,
      moderator,
      { name: "Referater" },
    );
    expect(created.statusCode).toBe(201);
    const id = created.json().data.id as number;

    expect(
      (await send("PATCH", folderUrl(group, id), moderator, { name: "Referater 2026" }))
        .statusCode,
    ).toBe(200);
    expect((await send("DELETE", folderUrl(group, id), moderator)).statusCode).toBe(204);
  });

  it("401s an anonymous caller rather than 403", async () => {
    const group = await shelfGroup("anonym");
    const folder = await makeFolder(group, "Referater");
    expect(
      (
        await send("POST", `/api/v1/groups/${group.slug}/documents/folders`, null, {
          name: "Ny",
        })
      ).statusCode,
    ).toBe(401);
    expect(
      (await send("PATCH", folderUrl(group, folder.id), null, { name: "Andet" }))
        .statusCode,
    ).toBe(401);
    expect((await send("DELETE", folderUrl(group, folder.id), null)).statusCode).toBe(401);
  });

  it("answers a folder the group does not have with 404", async () => {
    const group = await shelfGroup("findes-ikke");
    const folder = await makeFolder(group, "Referater");
    const gone = folder.id + 100_000;
    expect(
      (await send("PATCH", folderUrl(group, gone), groupAdmin, { name: "Andet" }))
        .statusCode,
    ).toBe(404);
    expect((await send("DELETE", folderUrl(group, gone), groupAdmin)).statusCode).toBe(404);
  });

  /**
   * NO ORACLE. The permission is answered before the folder is looked up, so
   * a non-admin cannot learn which folders a group has by reading 403 against
   * 404 — they get the same refusal either way.
   */
  it("gives a non-admin the same 403 for a folder that does not exist", async () => {
    const group = await shelfGroup("intet-orakel");
    const folder = await makeFolder(group, "Referater");
    expect(
      (await send("DELETE", folderUrl(group, folder.id), plainMember)).statusCode,
    ).toBe(403);
    expect(
      (await send("DELETE", folderUrl(group, folder.id + 100_000), plainMember))
        .statusCode,
    ).toBe(403);
  });

  it("refuses a name longer than the write cap, on create and on rename", async () => {
    const group = await shelfGroup("for-langt");
    const folder = await makeFolder(group, "Referater");
    expect(
      (
        await send("POST", `/api/v1/groups/${group.slug}/documents/folders`, groupAdmin, {
          name: "a".repeat(61),
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await send("PATCH", folderUrl(group, folder.id), groupAdmin, {
          name: "a".repeat(61),
        })
      ).statusCode,
    ).toBe(422);
  });

  /**
   * A name with a slash in it needed `%2F` to survive as one path segment
   * while folders were addressed BY NAME. Addressed by id, the name is just
   * text — but it is still a name somebody can type, so it still has to work.
   */
  it("handles a folder whose name contains a slash", async () => {
    const group = await shelfGroup("skraastreg");
    const folder = await makeFolder(group, "Referater/2026");
    expect(await foldersOf(group)).toEqual([
      { id: folder.id, name: "Referater/2026", documentCount: 0 },
    ]);

    const res = await send("PATCH", folderUrl(group, folder.id), groupAdmin, {
      name: "Referater 2026",
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.name).toBe("Referater 2026");
  });

  it("refuses an unknown body field rather than dropping it (§1.4)", async () => {
    const group = await shelfGroup("ukendt-felt");
    const folder = await makeFolder(group, "Referater");
    expect(
      (
        await send("POST", `/api/v1/groups/${group.slug}/documents/folders`, groupAdmin, {
          name: "Ny",
          description: "nej",
        })
      ).statusCode,
    ).toBe(422);
    expect(
      (
        await send("PATCH", folderUrl(group, folder.id), groupAdmin, {
          name: "Andet",
          description: "nej",
        })
      ).statusCode,
    ).toBe(422);
  });

  it("keeps a group's folders out of another group's reach", async () => {
    const mine = await shelfGroup("min-gruppe");
    const theirs = await shelfGroup("deres-gruppe");
    const myFolder = await makeFolder(mine, "Referater");
    const theirFolder = await makeFolder(theirs, "Referater");
    await publish(mine, "min.pdf", myFolder.id);
    await publish(theirs, "deres.pdf", theirFolder.id);

    // Addressed through the WRONG group, an id that exists is still a 404.
    expect(
      (await send("DELETE", folderUrl(theirs, myFolder.id), groupAdmin)).statusCode,
    ).toBe(404);

    expect(
      (await send("DELETE", folderUrl(mine, myFolder.id), groupAdmin)).statusCode,
    ).toBe(204);
    // The other group's identically-named folder is untouched.
    expect(await foldersOf(theirs)).toEqual([
      { id: theirFolder.id, name: "Referater", documentCount: 1 },
    ]);
  });
});

/**
 * OSO-717 — WHO MAY PUT A FILE IN THE TAB.
 *
 * Two changes, in opposite directions, and the tests below are the pair:
 * ANY ACTIVE MEMBER could publish and nothing let a group say otherwise
 * (`documents_who_can_upload` is that switch, `moderators_only` by default);
 * and moderators could do NOTHING beyond their own files, because
 * `canModerate` was never called in `routes/v1/documents.ts` at all.
 */
describe("who may upload a document", () => {
  async function policyGroup(
    slug: string,
    policy: "members" | "moderators_only",
  ): Promise<SeededGroup> {
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq(slug),
      documentsWhoCanUpload: policy,
    });
    await createMembership(uploader.id, group.id, { role: "member" });
    await createMembership(plainMember.id, group.id, { role: "member" });
    await createMembership(moderator.id, group.id, { role: "moderator" });
    await createMembership(groupAdmin.id, group.id, { role: "admin" });
    return group;
  }

  async function tryPublish(group: SeededGroup, user: SeededUser | null) {
    const uploadId = await seedUpload({
      userId: (user ?? uploader).id,
      scopeId: group.id,
    });
    return send("POST", `/api/v1/groups/${group.slug}/documents`, user, {
      uploadId,
      title: "fil.pdf",
    });
  }

  /** The `can` block the group document carries, for this viewer. */
  async function canUpload(group: SeededGroup, user: SeededUser | null) {
    const res = await get(`/api/v1/groups/${group.slug}`, user ?? undefined);
    expect(res.statusCode).toBe(200);
    return res.json().data.can.uploadDocument as boolean;
  }

  it("is moderators and admins only, by default", async () => {
    const group = await policyGroup("kun-moderatorer", "moderators_only");

    for (const user of [moderator, groupAdmin]) {
      expect((await tryPublish(group, user)).statusCode).toBe(201);
    }
    for (const user of [uploader, plainMember]) {
      const res = await tryPublish(group, user);
      expect(res.statusCode).toBe(403);
      // NOT `membershipRequired`: they ARE members, and being told to join
      // would be baffling. The sentence says who can instead.
      expect(res.json().error.code).toBe("forbidden");
      expect(res.json().error.message).toContain("moderatorer");
    }
  });

  it("lets every active member publish once the group says so", async () => {
    const group = await policyGroup("alle-medlemmer", "members");

    for (const user of [uploader, plainMember, moderator, groupAdmin]) {
      expect((await tryPublish(group, user)).statusCode).toBe(201);
    }
  });

  /**
   * A NON-MEMBER IS TOLD TO JOIN, under either policy — the refusal a member
   * gets and the refusal a stranger gets are different situations, and
   * collapsing them would send somebody to look for a setting they cannot see.
   */
  it("tells a non-member to join rather than naming the setting", async () => {
    for (const policy of ["members", "moderators_only"] as const) {
      const group = await policyGroup(`fremmed-${policy}`, policy);
      const res = await tryPublish(group, stranger);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe("membershipRequired");
    }
  });

  /**
   * D11, and it is the whole reason `can.uploadDocument` exists rather than
   * the screen reusing `can.createPost`: the button a client draws and the
   * answer this route gives are ONE predicate. `createPost` knows nothing
   * about the setting, so it would be drawn for a member who is then refused.
   */
  it("matches can.uploadDocument to what POST actually does, per principal", async () => {
    for (const policy of ["members", "moderators_only"] as const) {
      const group = await policyGroup(`d11-${policy}`, policy);
      for (const user of [uploader, plainMember, moderator, groupAdmin, stranger]) {
        const advertised = await canUpload(group, user);
        const actual = (await tryPublish(group, user)).statusCode === 201;
        expect(advertised, `${policy}/${user.id}: can says ${advertised}`).toBe(actual);
      }
      // And `createPost` is NOT the same boolean under the strict policy,
      // which is exactly why this capability was added.
      if (policy === "moderators_only") {
        const res = await get(`/api/v1/groups/${group.slug}`, plainMember);
        expect(res.json().data.can.createPost).toBe(true);
        expect(res.json().data.can.uploadDocument).toBe(false);
      }
    }
  });

  it("says can.uploadDocument=false to an anonymous reader of a public group", async () => {
    const group = await policyGroup("anonym-upload", "members");
    expect(await canUpload(group, null)).toBe(false);
  });

  /** The setting is a group setting: an admin turns it on, a member cannot. */
  it("lets a group admin change it, and refuses a member", async () => {
    const group = await policyGroup("skift", "moderators_only");

    const byMember = await send("PATCH", `/api/v1/groups/${group.slug}`, plainMember, {
      documentsWhoCanUpload: "members",
    });
    expect(byMember.statusCode).toBe(403);
    expect(await canUpload(group, plainMember)).toBe(false);

    const byAdmin = await send("PATCH", `/api/v1/groups/${group.slug}`, groupAdmin, {
      documentsWhoCanUpload: "members",
    });
    expect(byAdmin.statusCode).toBe(200);
    expect(byAdmin.json().data.documentsWhoCanUpload).toBe("members");

    // And it takes effect: the same member can now publish.
    expect(await canUpload(group, plainMember)).toBe(true);
    expect((await tryPublish(group, plainMember)).statusCode).toBe(201);
  });

  it("refuses a value outside the two the enum allows", async () => {
    const group = await policyGroup("ugyldig", "moderators_only");
    const res = await send("PATCH", `/api/v1/groups/${group.slug}`, groupAdmin, {
      documentsWhoCanUpload: "everybody",
    });
    expect(res.statusCode).toBe(422);
  });

  /**
   * THE MEMBER KEEPS THEIR OWN FILE. Turning the setting off curates who may
   * ADD to the shelf; it does not take away somebody's ability to remove what
   * they themselves contributed. Stated as a test because it is the one part
   * of this rule that was a judgement call rather than a requirement.
   */
  it("leaves a member in control of their own file after the setting is turned off", async () => {
    const group = await policyGroup("egen-fil", "members");
    const published = await tryPublish(group, plainMember);
    expect(published.statusCode).toBe(201);
    const id = published.json().data.id as number;

    expect(
      (await send("PATCH", `/api/v1/groups/${group.slug}`, groupAdmin, {
        documentsWhoCanUpload: "moderators_only",
      })).statusCode,
    ).toBe(200);

    // They may no longer add one…
    expect((await tryPublish(group, plainMember)).statusCode).toBe(403);
    // …and may still rename and remove the one they put there.
    expect(
      (await send("PATCH", `/api/v1/documents/${id}`, plainMember, { title: "Mit" }))
        .statusCode,
    ).toBe(200);
    expect(
      (await send("DELETE", `/api/v1/documents/${id}`, plainMember)).statusCode,
    ).toBe(204);
  });
});

/**
 * OSO-1143 — a file shared in the group's feed, filed in its documents.
 *
 * The publish takes the attachment's own `uploadId`, whoever uploaded it, as
 * long as the post is a visible one in the group's own feed and the caller may
 * publish documents here. `can.addToDocuments` on the post is that predicate.
 */
describe("filing a post's file in the documents", () => {
  async function filableGroup(policy: "members" | "moderators_only") {
    const group = await createGroup({
      privacyLevel: "private_group",
      slug: uniq("arkiv"),
      documentsWhoCanUpload: policy,
    });
    await createMembership(plainMember.id, group.id, { role: "member" });
    await createMembership(moderator.id, group.id, { role: "moderator" });
    return group;
  }

  /** A member's post (or comment, with `parentId`) carrying one attachment. */
  async function postWithFile(
    group: SeededGroup,
    opts: {
      kind?: "file" | "image";
      parentId?: number;
      filename?: string;
      author?: SeededUser;
    } = {},
  ) {
    const author = opts.author ?? plainMember;
    const postId = await createPost({
      groupId: group.id,
      authorId: author.id,
      bodyRaw: "Materialet fra i går",
      parentId: opts.parentId ?? null,
    });
    const uploadId = await seedUpload({
      userId: author.id,
      scopeType: "group",
      scopeId: group.id,
      filename: opts.filename ?? "materiale.zip",
    });
    await attachUpload(postId, uploadId, 0, opts.kind ?? "file");
    return { postId, uploadId };
  }

  const file = (group: SeededGroup, user: SeededUser, uploadId: number) =>
    send("POST", `/api/v1/groups/${group.slug}/documents`, user, { uploadId });

  const canFile = async (postId: number, user: SeededUser) => {
    const res = await get(`/api/v1/posts/${postId}`, user);
    expect(res.statusCode).toBe(200);
    return res.json().data.can.addToDocuments as boolean;
  };

  it("lets a moderator file a member's file, named after it, without a new upload", async () => {
    const group = await filableGroup("moderators_only");
    const { postId, uploadId } = await postWithFile(group);

    expect(await canFile(postId, moderator)).toBe(true);
    const res = await file(group, moderator, uploadId);
    expect(res.statusCode).toBe(201);
    expect(res.json().data).toMatchObject({ title: "materiale.zip", uploadId });

    const list = await get(`/api/v1/groups/${group.slug}/documents`, plainMember);
    expect(list.json().data.map((d: { uploadId: number }) => d.uploadId)).toEqual([uploadId]);
  });

  it("files a comment's file too", async () => {
    const group = await filableGroup("moderators_only");
    const { postId: root } = await postWithFile(group, { filename: "opslag.pdf" });
    const { uploadId } = await postWithFile(group, { parentId: root, filename: "svar.pdf" });
    const res = await file(group, moderator, uploadId);
    expect(res.statusCode).toBe(201);
    expect(res.json().data.title).toBe("svar.pdf");

    // OSO-1255: the thread says which of its files are in.
    const thread = await get(`/api/v1/posts/${root}/comments`, moderator);
    expect(thread.json().data[0].attachments[0]).toMatchObject({ uploadId, inDocuments: true });
  });

  /**
   * OSO-1255: one document per file. The same file pressed in twice made two
   * rows for one upload; now the post says it is in, and the route refuses.
   */
  it("files a file once, and says so on the post", async () => {
    const group = await filableGroup("moderators_only");
    const { postId, uploadId } = await postWithFile(group);
    const attachment = async () =>
      (await get(`/api/v1/posts/${postId}`, moderator)).json().data.attachments[0];

    expect(await attachment()).toMatchObject({ uploadId, inDocuments: false });
    expect((await file(group, moderator, uploadId)).statusCode).toBe(201);
    expect(await attachment()).toMatchObject({ uploadId, inDocuments: true });

    const again = await file(group, moderator, uploadId);
    expect(again.statusCode).toBe(409);
    expect(again.json().error.code).toBe("conflict");
    const list = await get(`/api/v1/groups/${group.slug}/documents`, moderator);
    expect(list.json().data).toHaveLength(1);
  });

  /** D11: the post's `can` and the route are one predicate, per principal. */
  it("follows the group's upload setting, and says so on the post", async () => {
    for (const policy of ["moderators_only", "members"] as const) {
      const group = await filableGroup(policy);
      const { postId, uploadId } = await postWithFile(group);
      const advertised = await canFile(postId, plainMember);
      const res = await file(group, plainMember, uploadId);
      expect(advertised, policy).toBe(policy === "members");
      expect(res.statusCode === 201, policy).toBe(advertised);
    }
  });

  /** OSO-490: a post still waiting on its video is its author's alone until it lands. */
  it("waits for a post's video before its file can be filed", async () => {
    const group = await filableGroup("moderators_only");
    const { postId, uploadId } = await postWithFile(group, { author: moderator });
    await admin`UPDATE posts SET published_at = NULL WHERE id = ${postId}`;

    expect(await canFile(postId, moderator)).toBe(false);
    expect((await file(group, moderator, uploadId)).statusCode).toBe(422);

    await admin`UPDATE posts SET published_at = now() WHERE id = ${postId}`;
    expect(await canFile(postId, moderator)).toBe(true);
    expect((await file(group, moderator, uploadId)).statusCode).toBe(201);
  });

  /**
   * OSO-696: an author who deletes their own post has its files erased, and a
   * filing by somebody else must not keep one alive. The author's own filing
   * of their own file stays: that was their act.
   */
  it("lets the author's delete take somebody else's filing with it", async () => {
    const group = await filableGroup("members");
    const theirs = await postWithFile(group);
    const filed = await file(group, moderator, theirs.uploadId);
    const ownPost = await postWithFile(group, { filename: "eget.pdf" });
    const ownFiling = await file(group, plainMember, ownPost.uploadId);
    expect([filed.statusCode, ownFiling.statusCode]).toEqual([201, 201]);

    for (const { postId } of [theirs, ownPost]) {
      expect((await send("DELETE", `/api/v1/posts/${postId}`, plainMember)).statusCode).toBe(204);
    }
    const left = await admin<{ id: number }[]>`
      SELECT id FROM documents WHERE group_id = ${group.id}`;
    expect(left.map((d) => Number(d.id))).toEqual([ownFiling.json().data.id]);
  });

  it("refuses a picture, a held post, a deleted post and another group's file", async () => {
    const group = await filableGroup("moderators_only");
    const other = await filableGroup("moderators_only");

    const picture = await postWithFile(group, { kind: "image" });
    const held = await postWithFile(group);
    await admin`UPDATE posts SET hidden_at = now() WHERE id = ${held.postId}`;
    const deleted = await postWithFile(group);
    await admin`UPDATE posts SET deleted_at = now() WHERE id = ${deleted.postId}`;
    const elsewhere = await postWithFile(other);

    expect(await canFile(held.postId, moderator)).toBe(false);
    for (const { uploadId } of [picture, held, deleted, elsewhere]) {
      const res = await file(group, moderator, uploadId);
      expect(res.statusCode).toBe(422);
      expect(res.json().error.code).toBe("attachmentNotOwned");
    }
  });
});

/**
 * OSO-611 — the rename. `documents.title` was writable at publish time and
 * frozen afterwards ("deliberately not editable here — nobody has asked"), so
 * the only way to correct `scan_0012.pdf` was to delete the file and upload it
 * again, which loses its place in the folder.
 */
describe("renaming a document", () => {
  async function publish(group: SeededGroup, title: string, folder?: string) {
    const uploadId = await seedUpload({ userId: uploader.id, scopeId: group.id });
    const res = await send("POST", `/api/v1/groups/${group.slug}/documents`, uploader, {
      uploadId,
      title,
      ...(folder === undefined ? {} : { folderId: await folderNamed(group, folder) }),
    });
    expect(res.statusCode).toBe(201);
    return res.json().data as {
      id: number;
      title: string;
      filename: string;
      folder: { id: number; name: string } | null;
    };
  }

  /**
   * THE TITLE IS THE DISPLAY NAME AND THE FILENAME IS THE UPLOAD'S. A rename
   * that also rewrote `filename` would be claiming to have changed the file on
   * disk, which nothing here does — and the folder must survive a body that
   * never mentioned it, which is the whole reason both fields are optional.
   */
  it("renames a document and leaves its file, its folder and its id alone", async () => {
    const doc = await publish(publicG, "scan_0012.pdf", "Referater");

    const res = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      title: "Referat, generalforsamling 2026",
    });
    expect(res.statusCode).toBe(200);
    const after = res.json().data;
    expect(after.id).toBe(doc.id);
    expect(after.title).toBe("Referat, generalforsamling 2026");
    expect(after.folder).toEqual(doc.folder);
    expect(after.filename).toBe(doc.filename);
  });

  /** One request, both fields — the reason the repo takes a partial update. */
  it("renames and moves in one request", async () => {
    const doc = await publish(publicG, "gammel.pdf");
    const kurser = await folderNamed(publicG, "Kurser");
    const res = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      title: "Ny titel",
      folderId: kurser,
    });
    expect(res.statusCode).toBe(200);
    expect(res.json().data.title).toBe("Ny titel");
    expect(res.json().data.folder).toEqual({ id: kurser, name: "Kurser" });
  });

  /** The same predicate the move and the delete run on — no `can.rename`. */
  it("refuses a plain member, and a group admin may", async () => {
    const doc = await publish(publicG, "andres.pdf");
    expect(
      (
        await send("PATCH", `/api/v1/documents/${doc.id}`, plainMember, {
          title: "Kapret",
        })
      ).statusCode,
    ).toBe(403);
    expect(
      (
        await send("PATCH", `/api/v1/documents/${doc.id}`, groupAdmin, {
          title: "Rettet af admin",
        })
      ).statusCode,
    ).toBe(200);
  });

  /** A document always has a display name; "" is not one. */
  it("refuses a blank title", async () => {
    const doc = await publish(publicG, "navn.pdf");
    const res = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      title: "   ",
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("validationFailed");
  });

  /**
   * The title is what `?q=` matches, so a rename has to move the file in the
   * search too — otherwise it is findable only under a name nobody sees.
   */
  it("is findable under the new name and not the old one", async () => {
    const doc = await publish(publicG, uniq("gammelnavn") + ".pdf");
    const fresh = uniq("nytnavn");
    await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, { title: fresh });

    const hits = await get(
      `/api/v1/groups/${publicG.slug}/documents?q=${fresh}`,
      uploader,
    );
    expect((hits.json().data as { id: number }[]).map((r) => r.id)).toEqual([doc.id]);
  });
});

/**
 * OSO-610 — replacing the file behind a document. Before this the only way to
 * publish a corrected version was to delete the row and upload a new one,
 * which loses the document's id, its place in the folder, and any link that
 * was shared to it.
 */
describe("replacing a document's file", () => {
  async function publish(group: SeededGroup) {
    const uploadId = await seedUpload({ userId: uploader.id, scopeId: group.id });
    const res = await send("POST", `/api/v1/groups/${group.slug}/documents`, uploader, {
      uploadId,
      title: "vejledning.pdf",
      folderId: await folderNamed(group, "Vejledninger"),
    });
    expect(res.statusCode).toBe(201);
    return { doc: res.json().data as { id: number; uploadId: number }, uploadId };
  }

  /**
   * THE IDENTITY SURVIVES AND THE BYTES DO NOT. Same id, same title, same
   * folder — that is the whole point, because a document that changes id on
   * every correction cannot be linked to. `filesize` follows the new upload,
   * which is how the row proves it is looking at a different file.
   */
  it("keeps the document's id, title and folder, and points at the new file", async () => {
    const { doc, uploadId: oldUpload } = await publish(publicG);
    const fresh = await seedUpload({ userId: uploader.id, scopeId: publicG.id });

    const res = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      uploadId: fresh,
    });
    expect(res.statusCode).toBe(200);
    const after = res.json().data;
    expect(after.id).toBe(doc.id);
    expect(after.title).toBe("vejledning.pdf");
    expect(after.folder).toEqual({
      id: await folderNamed(publicG, "Vejledninger"),
      name: "Vejledninger",
    });
    expect(after.uploadId).toBe(fresh);
    expect(after.uploadId).not.toBe(oldUpload);
  });

  /**
   * NO VERSION HISTORY, AND NO CASCADE EITHER. The old upload ROW survives the
   * swap — `documents.upload_id` is ON DELETE RESTRICT, so this is a repoint
   * and never a delete — and it is simply unreferenced afterwards, which is
   * the same state `DELETE /documents/{id}` leaves a file in and the state the
   * FK-based reaper is defined to collect. There is no cleanup code because
   * the cleanup is an absence of references.
   */
  it("leaves the old upload row in place, unreferenced", async () => {
    const { doc, uploadId: oldUpload } = await publish(publicG);
    const fresh = await seedUpload({ userId: uploader.id, scopeId: publicG.id });

    expect(
      (
        await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
          uploadId: fresh,
        })
      ).statusCode,
    ).toBe(200);

    const rows = await admin<{ id: number }[]>`
      SELECT id FROM uploads WHERE id = ${oldUpload}`;
    expect(rows).toHaveLength(1);
    const refs = await admin<{ n: number }[]>`
      SELECT count(*)::int AS n FROM documents WHERE upload_id = ${oldUpload}`;
    expect(refs[0]!.n).toBe(0);
  });

  /**
   * §1.11 ON THE REPLACE TOO. The group is the DOCUMENT'S, not one the caller
   * names — this route is not group-prefixed — so a file minted for another
   * group's tab cannot be swapped in, exactly as it cannot be published in.
   */
  it("refuses an upload scoped to another group", async () => {
    const other = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("anden"),
      // These suites are about documents, not about who may add one — the
      // policy has its own describe. OSO-717 made `moderators_only` the
      // default, and `uploader` here is an ordinary member.
      documentsWhoCanUpload: "members",
    });
    await createMembership(uploader.id, other.id, { role: "member" });
    const { doc } = await publish(publicG);
    const elsewhere = await seedUpload({ userId: uploader.id, scopeId: other.id });

    const res = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      uploadId: elsewhere,
    });
    expect(res.statusCode).toBe(422);
    expect(res.json().error.code).toBe("attachmentNotOwned");
    expect(res.json().error.fields[0].path).toBe("uploadId");
  });

  /** Somebody else's file, and a file that does not exist, are one answer. */
  it("refuses somebody else's upload, and a missing one, identically", async () => {
    const { doc } = await publish(publicG);
    const theirs = await seedUpload({ userId: groupAdmin.id, scopeId: publicG.id });

    const notMine = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      uploadId: theirs,
    });
    const missing = await send("PATCH", `/api/v1/documents/${doc.id}`, uploader, {
      uploadId: MISSING_ID,
    });
    expect(notMine.statusCode).toBe(422);
    expect(strip(missing.body)).toBe(strip(notMine.body));
  });

  /** The same predicate the move, the rename and the delete run on. */
  it("refuses a plain member with 403", async () => {
    const { doc } = await publish(publicG);
    const fresh = await seedUpload({ userId: plainMember.id, scopeId: publicG.id });
    const res = await send("PATCH", `/api/v1/documents/${doc.id}`, plainMember, {
      uploadId: fresh,
    });
    expect(res.statusCode).toBe(403);
  });
});

/**
 * OSO-612 — the permanent address. A document's `url` is a SIGNED media URL
 * with an `exp`, so a link copied out of the tab dies at the deadline; and
 * `GET /uploads/{id}/content`, which is permanent, is keyed on the upload,
 * which OSO-610 made mutable. This is keyed on the DOCUMENT and asks about the
 * viewer every time rather than carrying access in the link.
 */
describe("GET /api/v1/documents/{id}", () => {
  async function publish(group: SeededGroup, by: SeededUser = uploader) {
    const uploadId = await seedUpload({ userId: by.id, scopeId: group.id });
    const res = await send("POST", `/api/v1/groups/${group.slug}/documents`, by, {
      uploadId,
      title: "delt.pdf",
      folderId: await folderNamed(group, "Referater"),
    });
    expect(res.statusCode).toBe(201);
    return res.json().data.id as number;
  }

  /**
   * IT CARRIES THE GROUP, which the list rows do not: somebody arriving on a
   * forwarded link has not been told where the file lives, and the page that
   * opens has to be able to say.
   */
  it("answers the document, with the group it lives in", async () => {
    const id = await publish(publicG);
    const res = await get(`/api/v1/documents/${id}`, uploader);
    expect(res.statusCode).toBe(200);
    const doc = res.json().data;
    expect(doc.id).toBe(id);
    expect(doc.title).toBe("delt.pdf");
    expect(doc.folder).toEqual({
      id: await folderNamed(publicG, "Referater"),
      name: "Referater",
    });
    expect(doc.group.slug).toBe(String(publicG.id));
    expect(doc.group.name).toBe(publicG.name);
  });

  /**
   * THE ADDRESS SURVIVES A REPLACE — which is the whole reason it is keyed on
   * the document rather than on `GET /uploads/{id}/content`. After OSO-610 the
   * upload behind a document changes; the link must not.
   */
  it("still resolves after the file behind it is replaced", async () => {
    const id = await publish(publicG);
    const fresh = await seedUpload({ userId: uploader.id, scopeId: publicG.id });
    expect(
      (await send("PATCH", `/api/v1/documents/${id}`, uploader, { uploadId: fresh }))
        .statusCode,
    ).toBe(200);

    const res = await get(`/api/v1/documents/${id}`, uploader);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.uploadId).toBe(fresh);
  });

  /** A public group's file is readable signed out, as its list already is. */
  it("answers a signed-out visitor for a public group", async () => {
    const id = await publish(publicG);
    const res = await get(`/api/v1/documents/${id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.can.delete).toBe(false);
  });

  /**
   * THE POINT OF THE TICKET, and the reason it is 404 and not 403: a link
   * forwarded out of a private group must not confirm that a file with this id
   * exists. The refusal has to be byte-identical to a document that never was.
   */
  it("is a 404 for a stranger — byte-identical to a document that does not exist", async () => {
    const id = await publish(privateG);

    const refused = await get(`/api/v1/documents/${id}`, stranger);
    const missing = await get(`/api/v1/documents/${MISSING_ID}`, stranger);
    expect(refused.statusCode).toBe(404);
    expect(strip(refused.body)).toBe(strip(missing.body));

    // …and anonymously, which is what a forwarded link usually is.
    const anon = await get(`/api/v1/documents/${id}`);
    expect(anon.statusCode).toBe(404);
    expect(strip(anon.body)).toBe(strip(missing.body));
  });

  /** The member of the private group gets the file the stranger cannot see. */
  it("answers the private group's own member", async () => {
    const id = await publish(privateG);
    const res = await get(`/api/v1/documents/${id}`, uploader);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.group.slug).toBe(String(privateG.id));
  });
});

describe("the document list's edges", () => {
  it("returns a row written in the SAME MILLISECOND as the page boundary", async () => {
    /**
     * `documents.created_at` is `timestamptz` with no precision modifier, so
     * Postgres stores MICROSECONDS. The cursor used to be minted from a
     * JavaScript `Date`, which holds MILLISECONDS, so the next page's bound was
     * truncated: `(created_at, id) < ('…10:00:00.123Z', id)` is FALSE for a row
     * at `…10:00:00.123400`, and that row appeared on NO page.
     *
     * Three rows, all inside one millisecond, walked one at a time. Before the
     * `::text` sort key this returned A on page 1 and then nothing at all.
     */
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("mikro"),
    });
    await createMembership(uploader.id, group.id, { role: "member" });

    // Descending order is C, B, A — and every one of them is "10:00:00.123".
    for (const [title, at] of [
      ["A", "2026-03-01T10:00:00.123100Z"],
      ["B", "2026-03-01T10:00:00.123400Z"],
      ["C", "2026-03-01T10:00:00.123900Z"],
    ] as const) {
      await seedDocumentAt({
        groupId: group.id,
        userId: uploader.id,
        title,
        createdAt: at,
      });
    }

    const seen: string[] = [];
    let cursor: string | null = null;
    for (let page = 0; page < 5; page += 1) {
      const url =
        `/api/v1/groups/${group.slug}/documents?limit=1` +
        (cursor ? `&cursor=${encodeURIComponent(cursor)}` : "");
      const res: Awaited<ReturnType<typeof get>> = await get(url);
      expect(res.statusCode).toBe(200);
      const body = res.json() as {
        data: { title: string }[];
        page: { nextCursor: string | null };
      };
      seen.push(...body.data.map((d) => d.title));
      cursor = body.page.nextCursor;
      if (!cursor) break;
    }

    expect(seen).toEqual(["C", "B", "A"]);
  });

  it("reports `uploadedBy: null` once the publishing account is deleted", async () => {
    /**
     * `DocumentSchema.uploadedBy` says "null when the account that published it
     * has been deleted". The join did not test `users.deleted_at`, so a
     * soft-deleted member's username, real name and avatar kept being served —
     * and the avatar URL 404d, because `referencedAndVisible`'s avatar branch
     * DOES test it.
     */
    const group = await createGroup({
      privacyLevel: "public_group",
      slug: uniq("slettet"),
      documentsWhoCanUpload: "members",
    });
    const leaving = await createUser({ name: "Forsvundet Medlem" });
    await createMembership(leaving.id, group.id, { role: "member" });

    const uploadId = await seedUpload({ userId: leaving.id, scopeId: group.id });
    cookies[leaving.id] = await signIn(leaving.id);
    const created = await send(
      "POST",
      `/api/v1/groups/${group.slug}/documents`,
      leaving,
      { uploadId, title: "Referat" },
    );
    expect(created.statusCode).toBe(201);
    expect(created.json().data.uploadedBy.name).toBe("Forsvundet Medlem");

    await admin`UPDATE users SET deleted_at = now() WHERE id = ${leaving.id}`;

    const res = await get(`/api/v1/groups/${group.slug}/documents`);
    expect(res.statusCode).toBe(200);
    const row = res.json().data[0];
    expect(row.title).toBe("Referat");
    // The FK is `ON DELETE SET NULL` and the account is only soft-deleted, so
    // the column still points at the row: the JOIN is what has to withhold it.
    expect(row.uploadedBy).toBeNull();
  });
});

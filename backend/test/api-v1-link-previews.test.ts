import type { FastifyInstance } from "fastify";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildServer } from "../src/server.ts";
import {
  admin,
  closeFactories,
  createGroup,
  createMembership,
  createPost,
  createUser,
  uniq,
  type SeededGroup,
  type SeededUser,
} from "./factories.ts";
import { attachUpload, createUpload, signIn } from "./groups-factories.ts";

/**
 * GET /api/v1/link-previews — the access-control surface of a pasted link
 *
 * A rich card for an internal link publishes the target's name, excerpt, author
 * and group to whoever is reading the message the link sits in. That makes a
 * pasted link an ACCESS-CONTROL SURFACE, not a formatting feature, and the
 * failure mode is specific: a member of a secret group pastes a link to it into
 * a public group, and everyone who cannot see that group learns its name.
 *
 * So the matrix here is the same one §4.2 established, applied to a URL instead
 * of a path — and the headline assertion is again that a DENIED preview is
 * byte-identical to a MISSING one. If they differ, a pasted link becomes an
 * oracle: paste, look at the response, learn whether the thing exists.
 */

let app: FastifyInstance;

let owner: SeededUser;
let member: SeededUser;
let stranger: SeededUser;
let siteAdmin: SeededUser;

let publicG: SeededGroup;
let privateG: SeededGroup;
let secretG: SeededGroup;

let publicPostId: number;
let secretPostId: number;

const cookies: Record<string, string> = {};

const MISSING_ID = 987_654_321;
const MISSING_SLUG = "der-findes-ingen-gruppe-med-dette-slug";

const preview = (url: string, cookie?: string) =>
  app.inject({
    method: "GET",
    url: `/api/v1/link-previews?url=${encodeURIComponent(url)}`,
    ...(cookie ? { headers: { cookie } } : {}),
  });

/** Mint the group's open invitation link as its admin, and return `{id, url}`. */
async function mintInviteLink(slug: string): Promise<{ id: number; url: string }> {
  const headers = { cookie: cookies.owner!, "x-theta-client": "test/1.0" };
  const created = await app.inject({
    method: "POST",
    url: `/api/v1/groups/${slug}/invite-link`,
    headers,
  });
  expect(created.statusCode).toBe(201);
  const id = created.json<{ data: { id: number } }>().data.id;
  const link = await app.inject({
    method: "POST",
    url: `/api/v1/invite-links/${id}/link`,
    headers,
  });
  expect(link.statusCode).toBe(200);
  return { id, url: link.json<{ data: { url: string } }>().data.url };
}

beforeAll(async () => {
  app = await buildServer();
  await app.ready();

  owner = await createUser({ name: "Ejer" });
  member = await createUser({ name: "Medlem" });
  stranger = await createUser({ name: "Fremmed" });
  siteAdmin = await createUser({ name: "Site Admin", admin: true });

  for (const [k, u] of Object.entries({ owner, member, stranger, siteAdmin })) {
    cookies[k] = await signIn(u.id);
  }

  publicG = await createGroup({ privacyLevel: "public_group", slug: uniq("aaben") });
  privateG = await createGroup({ privacyLevel: "private_group", slug: uniq("privat") });
  secretG = await createGroup({ privacyLevel: "secret_group", slug: uniq("hemmelig") });

  for (const g of [publicG, privateG, secretG]) {
    await createMembership(owner.id, g.id, { role: "admin" });
    await createMembership(member.id, g.id);
  }

  publicPostId = await createPost({
    groupId: publicG.id,
    authorId: owner.id,
    bodyRaw: "Hej fra den aabne gruppe",
  });
  secretPostId = await createPost({
    groupId: secretG.id,
    authorId: owner.id,
    bodyRaw: "zqhemmeligtindhold kun for de indviede",
  });
});

afterAll(async () => {
  await app.close();
  await closeFactories();
});

describe("what resolves", () => {
  it("previews a post at its CURRENT address, /grupper/{id}/opslag/{id} (OSO-883)", async () => {
    const res = await preview(`https://app.theta.dk/grupper/${publicG.id}/opslag/${publicPostId}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ kind: "post", id: publicPostId });
  });

  it("previews a public group for an anonymous caller", async () => {
    const res = await preview(`/grupper/${publicG.slug}`);
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.kind).toBe("group");
    expect(data.name).toBe(publicG.name);
    expect(data.slug).toBe(String(publicG.id));
  });

  it("describes a group in plain text, not its markdown (OSO-1226)", async () => {
    const described = await createGroup({ privacyLevel: "public_group", slug: uniq("beskrevet") });
    await admin`UPDATE groups SET description = ${"## Om os\n\nVi **mødes** i [haven](https://ogtal.dk).\n\n- Kaffe"}
                WHERE id = ${described.id}`;
    const { data } = (await preview(`/grupper/${described.id}`)).json();
    expect(data.description).toBe("Om os Vi mødes i haven. Kaffe");
  });

  it("previews a post a member may read, with its excerpt and author", async () => {
    const res = await preview(`/opslag/${publicPostId}`, cookies.member);
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.kind).toBe("post");
    expect(data.excerpt).toContain("aabne gruppe");
    expect(data.authorName).toBe("Ejer");
  });

  it("never names the author of an anonymous post (OSO-884)", async () => {
    const anonId = await createPost({
      groupId: publicG.id,
      authorId: owner.id,
      bodyRaw: "Anonymt fra den aabne gruppe",
    });
    await admin`UPDATE posts SET is_anonymous = true WHERE id = ${anonId}`;
    // A group admin who is not the author sees a pseudonym in the feed, never
    // a name — so not here either.
    const groupAdmin = await createUser({ name: "Gruppeadmin" });
    await createMembership(groupAdmin.id, publicG.id, { role: "admin" });
    const adminCookie = await signIn(groupAdmin.id);
    for (const who of [cookies.member, cookies.owner, cookies.siteAdmin, adminCookie]) {
      const res = await preview(`/opslag/${anonId}`, who);
      expect(res.statusCode).toBe(200);
      const { data } = res.json();
      expect(data.kind).toBe("post");
      expect(data.authorName).toBe("");
      expect(JSON.stringify(data)).not.toContain("Ejer");
      expect(JSON.stringify(data)).not.toContain(`Bruger ${owner.id}`);
    }
  });

  it("accepts an absolute URL as well as a bare path", async () => {
    const res = await preview(
      `https://port.theta.dk/grupper/${publicG.slug}`,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().data.kind).toBe("group");
  });

  it("resolves the group-scoped post path too", async () => {
    const res = await preview(
      `/grupper/${publicG.slug}/opslag/${publicPostId}`,
      cookies.member,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().data.id).toBe(publicPostId);
  });
});

describe("what a link must never reveal", () => {
  it("does not preview a secret group for a non-member", async () => {
    const res = await preview(`/grupper/${secretG.slug}`, cookies.stranger);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain(secretG.name);
  });

  it("does not preview a secret group's POST for a non-member", async () => {
    const res = await preview(`/opslag/${secretPostId}`, cookies.stranger);
    expect(res.statusCode).toBe(404);
    // The canary is the whole point: the excerpt must not be in the body.
    expect(res.body).not.toContain("zqhemmeligtindhold");
  });

  it("does not preview a secret group for an ANONYMOUS caller", async () => {
    const res = await preview(`/grupper/${secretG.slug}`);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain(secretG.name);
  });

  /**
   * THE ORACLE TEST. A denied preview and a preview of something that never
   * existed must be indistinguishable, or pasting a link becomes a way to ask
   * "does this group exist?" and get an answer.
   */
  it("answers a denied link byte-identically to a nonexistent one", async () => {
    const denied = await preview(`/grupper/${secretG.slug}`, cookies.stranger);
    const missing = await preview(`/grupper/${MISSING_SLUG}`, cookies.stranger);

    expect(denied.statusCode).toBe(missing.statusCode);
    const norm = (b: string) => b.replace(/"requestId":"[^"]+"/, '"requestId":"X"');
    expect(norm(denied.body)).toBe(norm(missing.body));
  });

  it("answers a denied POST link byte-identically to a nonexistent one", async () => {
    const denied = await preview(`/opslag/${secretPostId}`, cookies.stranger);
    const missing = await preview(`/opslag/${MISSING_ID}`, cookies.stranger);

    expect(denied.statusCode).toBe(missing.statusCode);
    const norm = (b: string) => b.replace(/"requestId":"[^"]+"/, '"requestId":"X"');
    expect(norm(denied.body)).toBe(norm(missing.body));
  });

  /**
   * Ruling 3 (§6.1): the spec removed the ambient superuser, so a site admin
   * who was never added to a secret group does not see it — and a link must
   * not be the back door that puts it back.
   */
  it("does not let a site admin preview a secret group they never joined", async () => {
    const res = await preview(`/grupper/${secretG.slug}`, cookies.siteAdmin);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain(secretG.name);
  });

  it("still previews a PRIVATE group's shell, which is not secret", async () => {
    // §4.2: a private group's existence is public — applying to join it is the
    // product. Only its CONTENT is withheld. This is the line between the two.
    const res = await preview(`/grupper/${privateG.slug}`, cookies.stranger);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.name).toBe(privateG.name);
  });
});

/**
 * An open invitation link is its own kind — OSO-456.
 *
 * It used to fall through to the external crawler, which fetched the landing
 * page and read the SITE-WIDE OpenGraph tags off it, so every invitation
 * pasted into the app rendered "Theta / Find dit fællesskab" — naming neither
 * the group nor the fact that it was an invitation.
 *
 * The card names the group and NOTHING else, and that bound is not tidiness:
 * `GET /invite-links/token/{token}` is public and answers the name and slug
 * alone — no privacy level, no member count, no cover — because the holder may
 * be a stranger and the group may be secret. This card resolves from the same
 * token, so it must not be able to say more than the token already does.
 */
describe("an open invitation link", () => {
  it("names the group it leads to, and only the group", async () => {
    const { url } = await mintInviteLink(secretG.slug);

    // ANONYMOUS, and the group is SECRET. That is the ordinary case, not the
    // exotic one: an open link exists to be followed by somebody with no
    // account, which is why the lookup goes through the capability function.
    const res = await preview(url);

    expect(res.statusCode).toBe(200);
    const data = res.json<{ data: Record<string, unknown> }>().data;
    expect(data.kind).toBe("invite");
    expect(data.groupName).toBe(secretG.name);
    // Everything the token itself does not disclose is absent.
    expect(Object.keys(data).sort()).toEqual(["groupName", "kind", "path", "url"]);
  });

  /**
   * The card's address is built here, which is what keeps it from phishing.
   *
   * The HOST is deliberately not checked (see `parseInternalTarget`), and that
   * was harmless while every internal card was rendered as a path this handler
   * assembled. The invite card first rendered `url` — so a group named after a
   * real one, its own open link minted, and the token pasted under an
   * ATTACKER'S host produced a first-party-looking "Du er inviteret til
   * {gruppe}" card, with no domain shown anywhere, linking off-site.
   */
  it("answers a path of its own for a token pasted under a foreign host", async () => {
    const { url } = await mintInviteLink(publicG.slug);
    const token = url.split("/").pop()!;

    const res = await preview(`https://phish.example/invitationer/link/${token}`);

    expect(res.statusCode).toBe(200);
    const data = res.json<{ data: { path: string; url: string } }>().data;
    expect(data.path).toBe(`/invitationer/link/${token}`);
    expect(data.path).not.toContain("phish.example");
    // `url` is still the echo it is on every other kind — and still not a
    // thing to follow, which is what `path` exists to say.
    expect(data.url).toContain("phish.example");
  });

  it("does not resolve a non-http scheme, whatever its path spells", async () => {
    // `new URL("javascript:/invitationer/link/x").pathname` is the path.
    const { url } = await mintInviteLink(publicG.slug);
    const token = url.split("/").pop()!;

    const res = await preview(`javascript:/invitationer/link/${token}`);
    expect(res.statusCode).toBe(200);
    const data = res.json<{ data: { kind: string } | null }>().data;
    if (data !== null) expect(data.kind).toBe("external");
  });

  it("answers a malformed percent-escape rather than failing on it", async () => {
    // `decodeURIComponent("%E0%A4%A")` throws; this used to be a 500.
    for (const path of [
      "/invitationer/link/%E0%A4%A",
      "/grupper/%E0%A4%A",
    ]) {
      const res = await preview(`https://app.theta.dk${path}`);
      expect(res.statusCode, path).toBe(200);
      const data = res.json<{ data: { kind: string } | null }>().data;
      if (data !== null) expect(data.kind, path).toBe("external");
    }
  });

  it("accepts a bare path as well as the absolute url", async () => {
    const { url } = await mintInviteLink(publicG.slug);
    const res = await preview(new URL(url).pathname);

    expect(res.statusCode).toBe(200);
    expect(res.json().data.kind).toBe("invite");
  });

  /** Revoking takes the group's name back out of every card already shared. */
  it("stops naming the group once the link is revoked", async () => {
    const { id, url } = await mintInviteLink(privateG.slug);

    const before = await preview(url);
    expect(before.statusCode).toBe(200);
    expect(before.json().data.kind).toBe("invite");

    const revoked = await app.inject({
      method: "DELETE",
      url: `/api/v1/invite-links/${id}`,
      headers: { cookie: cookies.owner!, "x-theta-client": "test/1.0" },
    });
    expect(revoked.statusCode).toBe(204);

    // The same 404 a token that never existed gets — see the route's D7 note.
    expect((await preview(url)).statusCode).toBe(404);
    expect((await preview("/invitationer/link/aldrig-udstedt")).statusCode).toBe(404);
  });

  it("does not resolve the PERSONAL invitation path, which is somebody's mail", async () => {
    // `/invitationer/{token}` is addressed to one person; a preview card is
    // drawn for whoever the message was pasted in front of, who is not them.
    const res = await preview("/invitationer/en-personlig-token");
    expect(res.statusCode).toBe(200);
    const data = res.json<{ data: { kind: string } | null }>().data;
    if (data !== null) expect(data.kind).toBe("external");
  });
});

/**
 * OSO-613 — a shared document link renders as a card.
 *
 * Two rules, and they are the whole ticket. The card is built FROM THE ROW,
 * never by fetching our own address (that is the SSRF-guarded outward crawler
 * and the wrong mechanism); and it is resolved UNDER THE READER'S OWN
 * visibility, so a link forwarded out of a private group does not carry that
 * group's filenames with it.
 */
/** OSO-760: a shared post carries its author and its first picture. */
describe("a link to a post, embedded", () => {
  it("carries the author as a person and the first image, signed for a private group", async () => {
    const postId = await createPost({ groupId: privateG.id, authorId: owner.id, bodyRaw: "Se her" });
    const upload = await createUpload();
    await attachUpload(postId, upload, 0);
    await attachUpload(postId, await createUpload(), 1);

    const res = await preview(`/opslag/${postId}`, cookies.member);
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.author).toMatchObject({ id: owner.id, name: "Ejer" });
    expect(data.author.avatar.small).toBeTruthy();
    expect(data.imageUrl).toContain(`/media/${upload}/`);
    expect(data.imageUrl).toContain("sig=");
  });

  it("skips a first attachment that is not a ready raster image, and has none when nothing is", async () => {
    const postId = await createPost({ groupId: publicG.id, authorId: owner.id, bodyRaw: "Blandet" });
    const svg = await createUpload();
    await admin`UPDATE uploads SET extension = 'svg' WHERE id = ${svg}`;
    const waiting = await createUpload();
    await admin`UPDATE uploads SET status = 'processing' WHERE id = ${waiting}`;
    const photo = await createUpload();
    await attachUpload(postId, svg, 0);
    await attachUpload(postId, waiting, 1);
    await attachUpload(postId, photo, 2);

    const res = await preview(`/opslag/${postId}`, cookies.member);
    expect(res.json().data.imageUrl).toContain(`/media/${photo}/`);

    await admin`DELETE FROM post_attachments WHERE post_id = ${postId} AND upload_id = ${photo}`;
    const none = await preview(`/opslag/${postId}`, cookies.member);
    expect(none.json().data.imageUrl).toBeNull();
  });

  it("gives a stranger nothing of a private group's post, image included", async () => {
    const postId = await createPost({ groupId: privateG.id, authorId: owner.id, bodyRaw: "zqprivatbillede" });
    const upload = await createUpload();
    await attachUpload(postId, upload, 0);

    const res = await preview(`/opslag/${postId}`, cookies.stranger);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("zqprivatbillede");
    expect(res.body).not.toContain(`/media/${upload}/`);
  });

  /** The feed card says `author: null` for these; the preview named the author. */
  it("does not name the author of an anonymous post", async () => {
    const postId = await createPost({ groupId: publicG.id, authorId: owner.id, bodyRaw: "Anonymt" });
    await admin`UPDATE posts SET is_anonymous = true WHERE id = ${postId}`;

    const res = await preview(`/opslag/${postId}`, cookies.member);
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.author).toBeNull();
    expect(data.authorName).toBe("");
    // OSO-929: and says so, which a deleted author's null does not.
    expect(data.isAnonymous).toBe(true);
    expect(res.body).not.toContain("Ejer");
  });

  /**
   * OSO-929 — THE CARD IS THE READER'S. A private group's post: anonymous and a
   * signed-in stranger get the answer a post that never existed gets, and none
   * of its content; a member gets the post. A public group's post: everybody.
   */
  it("resolves a private group's post for its members only, and a public group's for anybody", async () => {
    const canary = "zqkunformedlemmerne";
    const postId = await createPost({ groupId: privateG.id, authorId: owner.id, bodyRaw: canary });
    const norm = (b: string) => b.replace(/"requestId":"[^"]+"/, '"requestId":"X"');
    const missing = await preview(`/grupper/${privateG.id}/opslag/${MISSING_ID}`);

    for (const who of [undefined, cookies.stranger]) {
      const res = await preview(`/grupper/${privateG.id}/opslag/${postId}`, who);
      expect(res.statusCode).toBe(404);
      expect(norm(res.body)).toBe(norm(missing.body));
      expect(res.body).not.toContain(canary);
    }

    const res = await preview(`/grupper/${privateG.id}/opslag/${postId}`, cookies.member);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({
      kind: "post",
      id: postId,
      groupName: privateG.name,
      isAnonymous: false,
      author: { id: owner.id, name: "Ejer" },
    });
    expect(res.json().data.excerpt).toContain(canary);

    for (const who of [undefined, cookies.stranger, cookies.member]) {
      const pub = await preview(`/grupper/${publicG.id}/opslag/${publicPostId}`, who);
      expect(pub.statusCode).toBe(200);
      expect(pub.json().data.excerpt).toContain("aabne gruppe");
    }
  });

  /** OSO-929: a card carries no "skjult" label, so a held post gets none — not even its author's. */
  it("previews no held, unpublished or deleted post, to its author or its group's admin either", async () => {
    for (const change of [
      (id: number) => admin`UPDATE posts SET hidden_at = now() WHERE id = ${id}`,
      (id: number) => admin`UPDATE posts SET published_at = NULL WHERE id = ${id}`,
      (id: number) => admin`UPDATE posts SET deleted_at = now() WHERE id = ${id}`,
    ]) {
      const postId = await createPost({ groupId: publicG.id, authorId: member.id, bodyRaw: "zqikkeher" });
      await change(postId);
      for (const who of [cookies.member, cookies.owner, undefined]) {
        const res = await preview(`/opslag/${postId}`, who);
        expect(res.statusCode).toBe(404);
        expect(res.body).not.toContain("zqikkeher");
      }
    }
  });

  it("resolves a post link from before OSO-883 to the post it became", async () => {
    const postId = await createPost({ groupId: publicG.id, authorId: owner.id, bodyRaw: "Gammel adresse" });
    const oldId = 1 + Math.floor(Math.random() * 1_000_000_000);
    await admin`INSERT INTO legacy_ids (entity, old_id, new_id) VALUES ('posts', ${oldId}, ${postId})`;

    const res = await preview(`/grupper/${publicG.slug}/opslag/${oldId}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toMatchObject({ kind: "post", id: postId });
  });
});

describe("a link to a document", () => {
  /** A published file, written straight to the table like the shelf's suite. */
  /**
 * A folder is a ROW since OSO-716, so a seeded document needs one to point at.
 * Memoised per (group, name): the unique index folds case and whitespace, and
 * a fixture that inserted "Referater" twice would collide with it.
 */
const previewFolders = new Map<string, number>();
async function folderIdFor(group: { id: number }, name: string): Promise<number> {
  const key = `${group.id}:${name.toLowerCase()}`;
  const known = previewFolders.get(key);
  if (known != null) return known;
  const [row] = await admin<{ id: number }[]>`
    INSERT INTO document_folders (group_id, name) VALUES (${group.id}, ${name})
    RETURNING id`;
  const id = Number(row!.id);
  previewFolders.set(key, id);
  return id;
}

async function seedDocument(
    group: SeededGroup,
    title: string,
    folder: string | null = null,
  ): Promise<number> {
    const sha1 = uniq("sha").replace(/-/g, "");
    const up = await admin<{ id: number }[]>`
      INSERT INTO uploads (user_id, sha1, original_filename, url, extension,
                           content_type, filesize, scope_type, scope_id)
      VALUES (${owner.id}, ${sha1}, 'scan_0012.pdf',
              ${"/uploads/default/original/1X/" + sha1 + ".pdf"}, 'pdf',
              'application/pdf', 2048, 'document', ${group.id})
      RETURNING id`;
    const doc = await admin<{ id: number }[]>`
      INSERT INTO documents (group_id, upload_id, uploaded_by_id, title, folder_id)
      VALUES (${group.id}, ${up[0]!.id}, ${owner.id}, ${title},
              ${folder === null ? null : await folderIdFor(group, folder)})
      RETURNING id`;
    return Number(doc[0]!.id);
  }

  const stripId = (body: string) => body.replace(/"requestId":"[^"]*"/, "*");

  it("renders the file, its size, its folder and its group", async () => {
    const id = await seedDocument(publicG, "Referat 2026", "Referater");
    const res = await preview(`/grupper/${publicG.slug}/dokumenter/${id}`);
    expect(res.statusCode).toBe(200);
    const data = res.json().data;
    expect(data.kind).toBe("document");
    expect(data.id).toBe(id);
    expect(data.title).toBe("Referat 2026");
    expect(data.extension).toBe("pdf");
    expect(data.filesize).toBe(2048);
    expect(data.folder).toBe("Referater");
    expect(data.groupSlug).toBe(String(publicG.id));
    expect(data.groupName).toBe(publicG.name);
  });

  /**
   * THE HEADLINE ASSERTION. Without it a link pasted into a public group tells
   * every reader the NAME OF A FILE in a secret one.
   */
  it("does not preview a secret group's document, byte-identically to a missing one", async () => {
    const id = await seedDocument(secretG, "zqhemmeligt-referat");

    const denied = await preview(
      `/grupper/${secretG.slug}/dokumenter/${id}`,
      cookies.stranger,
    );
    const missing = await preview(
      `/grupper/${secretG.slug}/dokumenter/${MISSING_ID}`,
      cookies.stranger,
    );
    expect(denied.statusCode).toBe(404);
    expect(missing.statusCode).toBe(404);
    expect(stripId(denied.body)).toBe(stripId(missing.body));

    // Anonymous is the usual holder of a forwarded link.
    expect(
      (await preview(`/grupper/${secretG.slug}/dokumenter/${id}`)).statusCode,
    ).toBe(404);
  });

  /** …and the member of that group does get the card. */
  it("previews the same document for somebody who is in the group", async () => {
    const id = await seedDocument(secretG, "zqhemmeligt-referat-2");
    const res = await preview(
      `/grupper/${secretG.slug}/dokumenter/${id}`,
      cookies.member,
    );
    expect(res.statusCode).toBe(200);
    expect(res.json().data.title).toBe("zqhemmeligt-referat-2");
  });

  /**
   * THE ID IS THE ADDRESS AND THE SLUG IS DECORATION — the same reading
   * OSO-612's page takes. A link whose slug names another group still resolves
   * to the document, and reports the document's OWN group.
   */
  it("resolves on the id even when the slug names another group", async () => {
    const id = await seedDocument(publicG, "Vedtaegter");
    const res = await preview(`/grupper/${privateG.slug}/dokumenter/${id}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.groupSlug).toBe(String(publicG.id));
  });

  /** The TAB is a screen, not a thing — only the file gets a card. */
  it("does not resolve the document tab itself", async () => {
    const res = await preview(`/grupper/${publicG.slug}/dokumenter`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toBeNull();
  });
});

/** OSO-769: a profile link, under `GET /users/{id}`'s rule (OSO-695). */
describe("a link to a profile", () => {
  it("names the person, with their face, for a signed-in reader", async () => {
    const res = await preview(`https://app.theta.dk/profil/${owner.id}`, cookies.stranger);
    expect(res.statusCode).toBe(200);
    const { data } = res.json();
    expect(data.kind).toBe("profile");
    expect(data.user.id).toBe(owner.id);
    expect(data.user.name).toBe("Ejer");
    expect(data.user.avatar.medium).toBeTruthy();
  });

  it("gives an anonymous reader no person, only the 404 a missing id gets", async () => {
    const anon = await preview(`/profil/${owner.id}`);
    const missing = await preview(`/profil/${MISSING_ID}`);
    expect(anon.statusCode).toBe(404);
    expect(anon.body).not.toContain("Ejer");
    const norm = (b: string) => b.replace(/"requestId":"[^"]+"/, '"requestId":"X"');
    expect(norm(anon.body)).toBe(norm(missing.body));
  });

  it("does not resolve a staged invite placeholder", async () => {
    const placeholder = await createUser({ name: "Zqstaged", staged: true });
    const res = await preview(`/profil/${placeholder.id}`, cookies.member);
    expect(res.statusCode).toBe(404);
    expect(res.body).not.toContain("Zqstaged");
  });

  it("reads only the digits-only address, as the page does", async () => {
    const res = await preview(`/profil/0${owner.id}`, cookies.member);
    expect(res.statusCode).toBe(200);
    const data = res.json<{ data: { kind: string } | null }>().data;
    if (data !== null) expect(data.kind).toBe("external");
  });
});

describe("urls that are not Theta links", () => {
  it("answers 200 rather than 404, and never a Theta shape", async () => {
    /**
     * Distinct from the denied 404 on purpose: the composer previews whatever
     * is pasted, and "not ours" is a normal answer, not a refusal.
     *
     * WHAT IS ASSERTED IS THE STATUS AND THE KIND, NOT `null`. This used to
     * require `data === null`, which is true only when the outbound crawl
     * FAILS — so the test passed on a host with no egress and failed on one
     * that can reach `dr.dk`, which is a flake rather than a rule. Both
     * outcomes are correct behaviour for a non-Theta link: `null` when the
     * crawl gives nothing, an `external` card when it gives something. What
     * must never happen is a 404, or an internal `kind` resolved from a URL
     * that names nothing here.
     */
    const res = await preview("https://www.dr.dk/nyheder");
    expect(res.statusCode).toBe(200);
    const data = res.json<{ data: { kind: string } | null }>().data;
    if (data !== null) expect(data.kind).toBe("external");
  });

  it("treats a Theta-shaped path on another host as a Theta link", async () => {
    // The host is deliberately not checked — see the route's comment. What
    // matters is that only the three known path shapes resolve.
    const res = await preview(`https://example.com/grupper/${publicG.slug}`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data.kind).toBe("group");
  });

  it("does not resolve a group SUB-PAGE as a group", async () => {
    const res = await preview(`/grupper/${publicG.slug}/medlemmer`);
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toBeNull();
  });

  it("shrugs off a malformed url", async () => {
    const res = await preview("ikke en url overhovedet");
    expect(res.statusCode).toBe(200);
    expect(res.json().data).toBeNull();
  });
});

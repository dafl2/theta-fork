import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { mediaRepo } from "../data/index.ts";
import type { ResolvedMedia } from "../data/media.ts";
import { notFound } from "../http/errors.ts";
import { deliverMedia } from "../modules/media/serve.ts";
import { snapToAllowedSize } from "../modules/media/variants.ts";
import { isSafeKey, urlForKey } from "../modules/uploads/store.ts";

/**
 * `GET /uploads/*` — A DELIBERATE COMPATIBILITY PATH, WITH A RETIREMENT TEST
 *
 * This file is the whole of what survived Step 4's deletion of `/theta/*`.
 * Everything else that used to live in `src/routes/uploads.ts` is gone:
 * `POST /uploads.json` (now `POST /api/v1/uploads`), `GET
 * /uploads/short-url/:token`, both `GET /user_avatar/…` shapes, both
 * `GET /letter_avatar_proxy/…` registrations, and
 * `PUT /u/:username/preferences/avatar/pick.json` (now `PATCH /api/v1/me`).
 * The reasoning for each of those deletions is written out in the header of
 * `src/routes/v1/uploads.ts`, which is the file that replaced them.
 *
 * ── WHY THIS ONE IS NOT A LEFTOVER ─────────────────────────────────────────
 *
 * The other legacy serving paths were kept on the argument that they are
 * "sitting in browser caches and in already-sent email" — i.e. they were
 * CACHES, and deleting a cache entry costs a 404 on revalidation.
 *
 * THIS ONE IS NOT A CACHE. `/uploads/default/original/1X/<sha1>.<ext>` is the
 * value stored in `uploads.url` AND IT IS WRITTEN INSIDE MIGRATED POST BODIES.
 * `src/etl/transform/body.ts` stripped `upload://` tokens and the anonymity
 * marker and NOTHING ELSE, so a migrated body that linked an image by plain
 * path still carries that path, and `PostCard.bodyHtml` re-renders it verbatim
 * to every reader. (`splitAttachments` accepting "a plain `/uploads/...` path
 * (older posts being edited)" is the same fact seen from the write side.)
 *
 * Deleting this route therefore does not expire a cache. It breaks the images
 * inside historical posts PERMANENTLY, for everyone, with no way back short of
 * rewriting stored bodies. Spec §2.14 says so in capitals: "NOT deleted; it
 * must survive Step 4 … Step 4 must not take it by association when
 * `src/routes/uploads.ts` is deleted around it."
 *
 * ── THE RETIREMENT CONDITION. READ THIS BEFORE DELETING THE FILE ────────────
 *
 * This route is retired when, and only when, BOTH of these have happened:
 *
 *   1. A verify derivation in `src/etl/verify.ts` counts
 *          select count(*) from posts where body_raw like '%/uploads/%'
 *      against the PRODUCTION corpus — not stage, whose every row is mock and
 *      which never reached the shard depths production has.
 *
 *   2. If that count is non-zero: a body-rewrite migration has replaced those
 *      paths with `/api/v1/media/<id>` and the count is zero afterwards.
 *
 * NOBODY HAS RUN THAT COUNT. Until somebody does, the number of historical
 * posts this route is holding up is unknown, and "the test suite is green" is
 * not evidence about it — the suite tests what the code does, not what the
 * corpus contains.
 *
 * ── ACCESS CONTROL ─────────────────────────────────────────────────────────
 *
 * The same predicate `/api/v1/media` uses, not the open serving Discourse did
 * with `secure_uploads = false`. Every protected image has an address of this
 * shape as well as a media one, and this is the address printed in migrated
 * bodies, so skipping the check here would be a hole straight through the
 * media endpoint. The consequence is deliberate: A PREVIOUSLY-SHARED LINK TO
 * PRIVATE CONTENT STOPS WORKING. Logged as a divergence.
 *
 * A refusal is 404 and never 403, matching `/api/v1/media` exactly — a
 * compatibility path that answered 403 where the new one answers 404 would be
 * a side channel for the existence of secret-group content.
 *
 * It is registered on the ROOT instance (see `src/server.ts`), so it inherits
 * the session hooks, the error handler, the rate limiter and the NUL-byte
 * guard, and it is NOT inside the `/api/v1` scope: it carries no envelope, is
 * absent from `openapi.json`, and has no generated client method. That is
 * correct. Nothing FETCHES this path — it is an `<img src>` target inside
 * content the server rendered.
 */
export async function compatUploadRoutes(app: FastifyInstance): Promise<void> {
  /**
   * Matched as a wildcard rather than as `/uploads/:site/:sha/:filename`
   * because the tree DEEPENS as an instance grows: Discourse writes
   * `original/1X/`, then `original/2X/a/`, then `original/3X/a/b/`. Stage only
   * ever reached 1X — exactly the kind of thing stage cannot tell us about
   * production — so the route matches the whole path and the depth stops
   * mattering.
   *
   * The wildcard also swallows `/uploads/short-url/<token>`, which Step 4
   * deleted: it is not a storage key, so it resolves to nothing and 404s.
   * That is the intended answer, not an oversight — see `routes/v1/uploads.ts`
   * for why the `upload://` scheme has no v1 twin.
   */
  app.get("/uploads/*", async (request, reply) => {
    const key = (request.params as { "*": string })["*"];
    if (!isSafeKey(key)) throw notFound();
    // `?download=1`, as on `/api/v1/media` (OSO-1628): a migrated body's file
    // link is this address, and the iOS file dialog fetches it the same way.
    const download = (request.query as { download?: unknown }).download === "1";

    const resolved = await request.data((ctx) =>
      mediaRepo.resolveMediaByUrl(ctx, urlForKey(key)),
    );
    if (resolved) return serveCompat(request, reply, resolved, null, download);

    /**
     * A DERIVED VARIANT HAS NO ROW. `default/optimized/1X/<sha1>_<size>.<ext>`
     * is a rendition, not an upload, so it is resolved back to its original by
     * the sha1 in the key — and the size is SNAPPED into the allowlist rather
     * than honoured, which is what stops this path being the F-6 hole by
     * another name. A cached page asking for `_137.png` gets the 240px
     * rendition; it does not get a 137px rendering made to order.
     */
    return serveOptimizedKey(request, reply, key, download);
  });

  /**
   * `/uploads/default/optimized/1X/<sha1>_<size>.<ext>` addressed directly —
   * what a cached page or a CDN retry looks like. The original is found from
   * the sha1 in the key, so the rendition regenerates rather than 404ing after
   * a cache wipe, and the size is snapped into the allowlist on the way.
   */
  async function serveOptimizedKey(
    request: FastifyRequest,
    reply: FastifyReply,
    key: string,
    download: boolean,
  ) {
    const match = /^default\/optimized\/1X\/([0-9a-f]{40})_(\d+)\.([a-z0-9]+)$/.exec(
      key,
    );
    if (!match) throw notFound();
    const [, sha1, rawSize] = match;
    const size = Number(rawSize);
    if (!Number.isFinite(size) || size < 1 || size > 4096) throw notFound();

    const resolved = await request.data((ctx) =>
      mediaRepo.resolveMediaBySha1(ctx, sha1!),
    );
    return serveCompat(request, reply, resolved, snapToAllowedSize(size), download);
  }

  /**
   * Authorize with the canonical predicate, then hand off to the same delivery
   * code `/api/v1/media` uses. No signature is involved, so no credential
   * expiry is passed and `deliverMedia` caches a protected file privately for
   * its default window.
   */
  async function serveCompat(
    request: FastifyRequest,
    reply: FastifyReply,
    resolved: ResolvedMedia | null,
    size: number | null,
    download: boolean,
  ) {
    if (!resolved || !resolved.verdict.visible) throw notFound();
    return deliverMedia(
      request,
      reply,
      resolved.row,
      size,
      resolved.verdict.tier,
      null,
      download,
    );
  }
}

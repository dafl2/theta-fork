import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { DataContext } from "../../data/context.ts";
import type { GroupAccessRow } from "../../data/groups.ts";
import { isSuspended } from "../../modules/groups/access.ts";
import { reactionsRepo, uploadsRepo } from "../../data/index.ts";
import {
  cursorFingerprint,
  decodeCursor,
  limitOf,
  pageInfo,
  paginationFields,
} from "../../http/cursor.ts";
import {
  AUTHENTICATED,
  defineRoute,
  groupExists,
  groupVisible,
} from "../../http/define-route.ts";
import { ok, okPage } from "../../http/envelope.ts";
import { requireGroupScope } from "../../http/group-scope.ts";
import {
  once,
  requestFingerprint,
} from "../../http/idempotency.ts";
import { Problem } from "../../http/problems.ts";
import { IMAGE_EXTENSIONS } from "../../lib/mime.ts";
import {
  conflictsWithStandard,
  CUSTOM_SHORTCODE_RE,
  normaliseShortcode,
} from "../../modules/reactions/emoji.ts";
import {
  canAddCustomEmoji,
  customEmojiCapabilities,
  type EmojiViewer,
} from "../../modules/reactions/capabilities.ts";
import { legacyMediaIds, relocateEmojiUrl } from "../../modules/media/relocate.ts";
import { EMOJI_VARIANT } from "../../modules/media/variants.ts";
import { isPublicTier, publicTierSet } from "../../modules/media/tier.ts";
import { serializeCustomEmoji } from "../../modules/reactions/serialize.ts";
import { mediaUrlV1Variant } from "../../modules/media/sign-url.ts";
import { canWriteToScope, scopeAdmits } from "../../modules/uploads/scope.ts";
import {
  CreateCustomEmojiBodySchema,
  CustomEmojiSchema,
  OwnEmojiSchema,
  ShortcodeAvailabilitySchema,
} from "../../schemas/emoji.ts";
import { EmojiUseSchema } from "../../schemas/posts.ts";
import { t } from "../../lib/i18n.ts";
import uploadMessages from "../../messages/uploads.ts";
import httpMessages from "../../messages/http.ts";

/**
 * CUSTOM EMOJI, AND THE PICKER'S "FREQUENTLY USED" ROW — spec §2.6 #61, §2.7
 *
 * Five operations. Four are the group's own emoji; the fifth is
 * `GET /me/emoji-frequencies`, which lives here rather than with the user
 * domain because what it returns is decided by CUSTOM EMOJI VISIBILITY, not by
 * anything about the viewer's profile.
 *
 * TWO OF THE FIVE DELIBERATELY BREAK A RULE THIS SURFACE OTHERWISE KEEPS, and
 * both are called out at the route so the next reader does not "fix" them:
 *
 *   `GET  /groups/{ref}/emojis/{shortcode}` answers 200 for a shortcode that
 *   does not exist. §2.7 #65 states the reason: a 404 cannot express
 *   "collides with a STANDARD emoji", which is a different answer from "free"
 *   and from "taken by this group".
 *
 * (`GET /me/emoji-frequencies` USED to answer a bare `data: []`, following
 * the precedent `GET /posts/{id}/reactions` set. Ruling D-B made both of them
 * cursor pages: D4 admits no exceptions, and paging is the one thing that
 * cannot be added to a shipped array. The picker asks for `?limit=12`, which
 * is the cap `EmojiFrequency.top_for` used to hard-code — it is the CLIENT's
 * number now, and `hasMore` tells it whether a "see all" affordance is worth
 * drawing.)
 */

const RefParams = z.object({
  ref: z.string().min(1).meta({ description: "Group id or slug" }),
});

const ShortcodeParams = RefParams.extend({
  shortcode: z.string().min(1).max(64),
});

export async function emojiRoutes(app: FastifyInstance): Promise<void> {
  /* the reads */

  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/emojis",
    /**
     * §2.7's auth column says `member`; this declares the CONTENT rule, and
     * the difference is deliberate.
     *
     * `GET /theta/groups/:id/emojis` skipped `ensure_logged_in` entirely and
     * served anonymous callers on a public group — and it had to, because
     * custom emoji are rendered INSIDE PUBLIC POSTS. A member-only rule would
     * break rendering for exactly the readers a public group exists for.
     * `group:content` is the closest thing the visibility vocabulary can say
     * and it is what the legacy `requireVisibleGroup` enforced: public, or an
     * effective member. A private group's emoji are 404, identically to a
     * group that does not exist.
     */
    visibility: groupVisible,
    summary: "Gruppens egne emoji.",
    description:
      "Cursor-paged (D4) where the legacy route returned everything. " +
      "`hasMore: false` is the picker's \"complete, filter locally\" signal, " +
      "which is why `limit` may go to 100. A group with custom emoji switched " +
      "off answers an EMPTY page, not 403 — the picker calls this " +
      "unconditionally and an error breaks it (legacy behaviour, kept).",
    schema: {
      params: RefParams,
      querystring: z.strictObject({ ...paginationFields }),
    },
    response: { collection: CustomEmojiSchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      const limit = limitOf(request.query);
      const fingerprint = cursorFingerprint("groupEmojis", access.groupId);
      const after = request.query.cursor
        ? decodeCursor(request.query.cursor, fingerprint)
        : null;

      const result = await request.data(async (ctx) => {
        const settings = await reactionsRepo.groupEmojiSettings(ctx, access.groupId);
        if (!settings?.customEmojisEnabled) {
          return {
            rows: [],
            hasMore: false,
            last: null,
            viewer: anonViewer(),
            publicUploads: new Set<number>() as ReadonlySet<number>,
          };
        }
        const viewer = await emojiViewer(ctx, request.viewer.id, access);
        const page = await reactionsRepo.customEmojiPage(ctx, access.groupId, {
          limit,
          after,
        });
        /**
         * ONE TIER STATEMENT FOR THE PAGE. Every emoji URL is signed or not
         * according to `src/data/media.ts`'s anonymous verdict — never
         * according to `access.privacyLevel`, which is in scope right here and
         * would be a second statement of that predicate.
         */
        const publicUploads = await publicTierSet(
          ctx,
          page.rows.map((row) => row.uploadId),
        );
        return { ...page, viewer, publicUploads };
      });

      return okPage(
        result.rows.map((row) =>
          serializeCustomEmoji(
            row,
            result.viewer,
            result.publicUploads.has(row.uploadId),
          ),
        ),
        pageInfo({
          limit,
          hasMore: result.hasMore,
          fingerprint,
          last: result.last,
        }),
      );
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/groups/:ref/emojis/:shortcode",
    visibility: groupVisible,
    summary: "Er denne shortcode ledig i gruppen?",
    description:
      "THIS ROUTE DOES NOT 404 ON AN ABSENT SHORTCODE, and that is deliberate " +
      "(§2.7 #65): 404 cannot express \"collides with a standard emoji\", " +
      "which is a different answer from \"free\". Do not `fix` it into one — " +
      "the composer's live validation switches on `conflict`.",
    schema: { params: ShortcodeParams },
    response: { data: ShortcodeAvailabilitySchema },
    handler: async (request) => {
      const { access } = requireGroupScope(request);
      const shortcode = normaliseShortcode(request.params.shortcode);

      return ok(
        await request.data(async (ctx) => {
          /**
           * The legacy check gated on `requireCanAddEmojis`, so a member who
           * may not ADD got a 403 for ASKING. §2.7 gives it the `member` rule,
           * so the add-permission gate is dropped: whether a name is free is
           * not a secret from somebody who can see the emoji list.
           */
          if (conflictsWithStandard(shortcode)) {
            return { shortcode, available: false, conflict: "standard" as const };
          }
          if (!CUSTOM_SHORTCODE_RE.test(shortcode)) {
            return { shortcode, available: false, conflict: "invalid" as const };
          }
          if (await reactionsRepo.customEmojiExists(ctx, access.groupId, shortcode)) {
            return { shortcode, available: false, conflict: "group" as const };
          }
          return { shortcode, available: true, conflict: null };
        }),
      );
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/me/emoji-frequencies",
    visibility: AUTHENTICATED,
    summary: "Dine mest brugte emoji, til pickerens øverste række.",
    /**
     * A CURSOR PAGE, NOT A BARE ARRAY (ruling D-B).
     * It shipped as `data: EmojiUse[]` following the precedent
     * `GET /posts/{id}/reactions` set. D4 says one cursor scheme on every
     * collection with no exceptions, and extends it to short lists by name,
     * because paging cannot be retrofitted onto a client that has already
     * consumed `data` as an array. Both operations are pages now; the
     * precedent is corrected rather than propagated.
     *
     * `limit` defaults to 20, which is wider than the picker's row wants —
     * the picker asks for `?limit=12` and gets `hasMore` to tell it whether
     * "see all" is worth drawing.
     */
    description:
      "`?groups=1,2` scopes which groups' CUSTOM emoji may appear (§1.4 set " +
      "membership). OMITTING it means standard emoji only, which is what the " +
      "DM picker needs before its shared groups have loaded. Cursor-paged " +
      "(D4/D-B) on `(count, lastUsedAt, id)` descending.",
    schema: {
      querystring: z.strictObject({
        /**
         * `?group_ids[]=1&group_ids[]=2` becomes `?groups=1,2` (§1.4: a set is
         * a comma-separated list, camelCase). Bounded so a caller cannot ask
         * the emoji map for ten thousand groups.
         */
        groups: z.string().max(500).optional(),
        ...paginationFields,
      }),
    },
    response: { collection: EmojiUseSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");

      const requested = parseGroupSet(request.query.groups);
      const limit = limitOf(request.query);
      /**
       * THE GROUP SET IS IN THE FINGERPRINT. It decides which custom rows are
       * selected at all, so a cursor minted against `?groups=1,2` names a
       * position in a different row set from `?groups=3` — §1.3's
       * `cursorMismatch`, not a subtly wrong page.
       */
      const fingerprint = cursorFingerprint(
        "emojiFrequencies",
        request.viewer.id ?? 0,
        requested.join(","),
      );
      const after = request.query.cursor
        ? decodeCursor(request.query.cursor, fingerprint)
        : null;

      const page = await request.data(async (ctx) => {
          /**
           * OSO-389, PORTED INTACT. `user_emoji_frequencies` HAS NO GROUP.
           * The table records `(user, emoji, count, custom_emoji_url)` and
           * nothing about WHERE the emoji was used. So a custom shortcode the
           * viewer used in group A would otherwise be offered — with A's image
           * — in the picker for group B, which both looks broken and leaks
           * that a shortcode exists somewhere the viewer will not say.
           *
           * Two rules close it, and both matter:
           *   1. a custom shortcode is returned ONLY if it belongs to one of
           *      the NAMED groups, and
           *   2. its `url` is RE-RESOLVED from `customEmojiMap` — which
           *      applies `groupVisible` — rather than trusted from the stored
           *      row, which may name an image in a group the viewer has since
           *      left.
           * First group wins on a shortcode clash, as in
           * `EmojiFrequency.custom_emoji_urls`.
           */
        const maps = await reactionsRepo.customEmojiMap(ctx, requested);
        const urls = new Map<string, string>();
        for (const groupId of requested) {
          for (const [shortcode, url] of maps.get(groupId) ?? []) {
            if (!urls.has(shortcode)) urls.set(shortcode, url);
          }
        }

        /**
         * AND ONTO THE v1 BUILDER. `customEmojiMap` builds `/theta/media/<id>`
         * — the repository's own wire format, correct for the `/theta` routes
         * that also read it and a countdown here, because §2.14 deletes that
         * prefix at Step 4. The string names an upload row, so it is parsed
         * back to it and rebuilt signed-or-plain at the tier the one canonical
         * predicate reports. One statement for the whole picker.
         */
        const publicUploads = await publicTierSet(
          ctx,
          legacyMediaIds(urls.values()),
        );
        for (const [shortcode, url] of urls) {
          const relocated = relocateEmojiUrl(url, publicUploads);
          if (relocated != null) urls.set(shortcode, relocated);
        }

        /**
         * QR13's `limit * 3` WINDOW IS GONE, and its disappearance is the
         * point rather than a tidy-up. It existed because rows were dropped
         * AFTER the query, and an over-fetch window cannot coexist with a
         * cursor: `hasMore` and the tail would describe the UNFILTERED set,
         * so a page would report a boundary at a row the caller never
         * emitted. The allowed shortcodes go into the SQL instead, so
         * `limit + 1` is honest and OSO-389 is enforced by the query.
         */
        const result = await reactionsRepo.emojiFrequencyPage(ctx, user.id, {
          limit,
          after,
          allowedCustom: [...urls.keys()],
        });

        return {
          rows: result.rows.map((row) => ({
            emoji: row.emoji,
            /**
             * RE-RESOLVED, never trusted from the stored row — the second
             * half of OSO-389. `user_emoji_frequencies.custom_emoji_url` is a
             * snapshot that may name an image in a group the viewer has since
             * left; `urls` came from `customEmojiMap`, which applies
             * `groupVisible`. A standard emoji has no image at all.
             */
            url: row.customEmojiUrl == null ? null : (urls.get(row.emoji) ?? null),
            count: row.count,
          })),
          hasMore: result.hasMore,
          last: result.last,
        };
      });

      return okPage(
        page.rows,
        pageInfo({ limit, hasMore: page.hasMore, fingerprint, last: page.last }),
      );
    },
  });

  defineRoute(app, {
    method: "GET",
    url: "/me/emojis",
    visibility: AUTHENTICATED,
    summary: "Dine egne emojis fra dine grupper, til at genbruge i en anden gruppe.",
    description:
      "OSO-1530. The emoji the viewer created, in groups they can still see, " +
      "ONE PER IMAGE (sha1; the newest row wins), newest first. " +
      "`?exceptGroup=<id>` drops every image that group already has. An " +
      "entry's `id` goes to `POST /groups/{ref}/emojis` as `fromEmojiId`.",
    schema: {
      querystring: z.strictObject({
        exceptGroup: z.coerce.number().int().positive().optional(),
        ...paginationFields,
      }),
    },
    response: { collection: OwnEmojiSchema },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const exceptGroupId = request.query.exceptGroup ?? null;
      const limit = limitOf(request.query);
      const fingerprint = cursorFingerprint("ownEmojis", user.id, exceptGroupId ?? 0);
      const after = request.query.cursor
        ? decodeCursor(request.query.cursor, fingerprint)
        : null;

      const page = await request.data(async (ctx) => {
        const result = await reactionsRepo.ownEmojiPage(ctx, user.id, {
          exceptGroupId,
          limit,
          after,
          usable: { maxBytes: MAX_EMOJI_BYTES, imageExtensions: [...IMAGE_EXTENSIONS] },
        });
        const publicUploads = await publicTierSet(
          ctx,
          result.rows.map((row) => row.uploadId),
        );
        return { ...result, publicUploads };
      });

      return okPage(
        page.rows.map((row) => ({
          id: row.id,
          shortcode: row.shortcode,
          url: mediaUrlV1Variant(row.uploadId, EMOJI_VARIANT, page.publicUploads.has(row.uploadId)),
        })),
        pageInfo({ limit, hasMore: page.hasMore, fingerprint, last: page.last }),
      );
    },
  });

  /* the writes */

  defineRoute(app, {
    method: "POST",
    url: "/groups/:ref/emojis",
    /**
     * EXISTENCE, not content — the same call `POST /groups/{ref}/posts` makes.
     * §1.5: a denied WRITE is a 403, and a non-member of a PRIVATE group is
     * looking at its shell right now, so a 404 would invent a secret out of a
     * group in front of them. A SECRET group is still 404, from the guard.
     */
    visibility: groupExists,
    status: 201,
    summary: "Tilføj en emoji til gruppen.",
    description:
      "Who may add is the group's own `customEmojisWhoCanAdd` setting — " +
      "admins only, or any active member — and the admin arm honours " +
      "parent-group inheritance because it asks the same SQL function the RLS " +
      "write policies do. `Idempotency-Key` is ACCEPTED but not required: D13 " +
      "does not name custom emoji, and `409 shortcodeTaken` already makes a " +
      "double-tap safe.",
    schema: { params: RefParams, body: CreateCustomEmojiBodySchema },
    response: { data: CustomEmojiSchema },
    handler: async (request, reply) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      const shortcode = normaliseShortcode(request.body.shortcode);
      const { uploadId: givenUploadId, fromEmojiId } = request.body;
      const key = idempotencyKeyIfPresent(request.headers["idempotency-key"]);

      const created = await request.data(async (ctx) => {
        const viewer = await emojiViewer(ctx, user.id, access);
        const settings = await reactionsRepo.groupEmojiSettings(ctx, access.groupId);
        if (!settings) throw new Problem("notFound");

        /**
         * THE SAME PREDICATE `can.addCustomEmoji` IS COMPUTED FROM (D11) —
         * `Theta::CustomEmojisController#ensure_can_add_emojis`, ported. The
         * feature being OFF is a 403 here and an empty LIST on the read,
         * which is the legacy split and the right one: a picker with no rows
         * still works, a composer that silently discards an emoji does not.
         */
        if (!canAddCustomEmoji(settings, viewer)) {
          throw new Problem("forbidden", {
            message: t(uploadMessages).cannotAddEmoji,
          });
        }

        const work = async () => {
          if (conflictsWithStandard(shortcode)) {
            throw new Problem("validationFailed", {
              message: t(uploadMessages).shortcodeReserved,
            });
          }
          if (!CUSTOM_SHORTCODE_RE.test(shortcode)) {
            throw new Problem("validationFailed", {
              message: t(uploadMessages).shortcodeFormat,
            });
          }
          if (await reactionsRepo.customEmojiExists(ctx, access.groupId, shortcode)) {
            // The legacy generic conflict becomes the named code §2.7 asks
            // for, so a client can tell "that name is taken" from every other
            // 409 without parsing Danish.
            throw new Problem("shortcodeTaken", {
              message: t(uploadMessages).shortcodeExists,
            });
          }
          /**
           * OSO-1530: one of the caller's own emoji from another group. The
           * group gets its OWN upload row for the same stored bytes, minted
           * for `{emoji, this group}` and owned by the caller, which is the
           * row a re-upload of the file would have written. Everything below
           * then asks the same questions of it as of an uploaded file; a
           * refusal rolls the copy back with the transaction.
           */
          const uploadId =
            fromEmojiId != null
              ? await copyOwnEmojiUpload(ctx, {
                  fromEmojiId,
                  userId: user.id,
                  groupId: access.groupId,
                })
              : givenUploadId!;
          await requireUsableEmojiUpload(ctx, {
            uploadId,
            userId: user.id,
            groupId: access.groupId,
            field: fromEmojiId != null ? "fromEmojiId" : "uploadId",
          });

          const id = await reactionsRepo.createCustomEmoji(ctx, {
            groupId: access.groupId,
            createdById: user.id,
            shortcode,
            uploadId,
          });
          const row = await reactionsRepo.findCustomEmoji(ctx, access.groupId, id);
          if (!row) throw new Problem("internalError");
          return serializeCustomEmoji(
            row,
            viewer,
            await isPublicTier(ctx, row.uploadId),
          );
        };

        if (key == null) return { replay: false, result: await work() };
        return once(
          ctx,
          {
            userId: user.id,
            key,
            requestHash: requestFingerprint(request),
            status: 201,
          },
          work,
        );
      });

      void reply.header(
        "Location",
        `/api/v1/groups/${access.groupId}/emojis/${created.result.shortcode}`,
      );
      return ok(
        created.result,
        created.replay ? { idempotentReplay: true } : {},
      );
    },
  });

  defineRoute(app, {
    method: "DELETE",
    url: "/groups/:ref/emojis/:shortcode",
    visibility: groupExists,
    summary: "Fjern en emoji fra gruppen.",
    description:
      "THE CREATOR, OR A GROUP ADMIN — which REVERSES QR11 (§6.1 ruling 5). " +
      "The plugin was admin-only with an unexplained rationale; nothing " +
      "breaks when a member removes their own, because a reaction snapshots " +
      "the emoji's URL at write time and keeps rendering.",
    schema: { params: ShortcodeParams },
    response: { noContent: true },
    handler: async (request) => {
      const user = request.optionalUser();
      if (!user) throw new Problem("unauthenticated");
      const { access } = requireGroupScope(request);
      const shortcode = normaliseShortcode(request.params.shortcode);

      await request.data(async (ctx) => {
        const row = await reactionsRepo.findCustomEmojiByShortcode(
          ctx,
          access.groupId,
          shortcode,
        );
        // Absent, or in a group whose CONTENT the viewer may not read. The
        // route's guard applied the weaker EXISTENCE rule so the write could
        // 403 rather than 404 — but an emoji the viewer cannot see is still
        // simply not there.
        if (!row) throw new Problem("notFound");

        const viewer = await emojiViewer(ctx, user.id, access);
        /**
         * THE PREDICATE `can.delete` IS COMPUTED FROM (D11) — the function,
         * not a copy of the rule. This used to be an inline
         * `isCreator || isGroupAdmin`, a second expression of the same rule
         * with nothing keeping the two in step; the day one of them gained
         * the active-membership term the other would have kept drawing a
         * button that answers 403.
         */
        if (!customEmojiCapabilities(row, viewer).delete) {
          throw new Problem("forbidden", {
            message: t(uploadMessages).cannotRemoveEmoji,
          });
        }

        await reactionsRepo.deleteCustomEmojiByShortcode(
          ctx,
          access.groupId,
          shortcode,
        );
      });
    },
  });
}

/* helpers */

/**
 * The three facts every emoji decision is made from, loaded once.
 *
 * `isGroupAdmin` calls `app_is_group_admin()` — the SAME SQL function the RLS
 * write policies call — so parent-group admin inheritance is honoured
 * identically by the service layer and by the database (QR5's write arm).
 * Platform staff used to be OR'd in here as the write bypass QR4 recorded;
 * that arm went with OSO-517 — `app_is_group_admin()` has never had one, so
 * the service layer was promising a write the policy refused.
 */
async function emojiViewer(
  ctx: DataContext,
  viewerId: number | null,
  access: GroupAccessRow,
): Promise<EmojiViewer> {
  if (viewerId == null) return anonViewer();
  return {
    id: viewerId,
    isActiveMember: access.status === "active",
    isSuspended: isSuspended(access),
    isGroupAdmin: await reactionsRepo.isGroupAdmin(ctx, access.groupId),
  };
}

function anonViewer(): EmojiViewer {
  return { id: null, isActiveMember: false, isSuspended: false, isGroupAdmin: false };
}

/**
 * IS THIS UPLOAD THE CALLER'S, AND WAS IT MINTED FOR *THIS GROUP'S* EMOJI?
 *
 * §1.11 / D16 / ruling R6 — the same three questions `PATCH /me` asks about an
 * avatar (`checkUploadUsable` in routes/v1/users.ts) and `composePost` asks
 * about an attachment (`contentRepo.findUploads` + `scopeAdmits`). This route
 * used to ask only `SELECT id FROM uploads WHERE id = ?`, and that is a real
 * hole rather than a missing nicety:
 *
 *   `custom_emojis.upload_id` is ONE OF THE EIGHT REFERENCE BRANCHES
 *   `src/data/media.ts#referencedAndVisible` derives an upload's visibility
 *   from. Inserting a row here therefore RE-TIERS the file it names. An active
 *   member of a PUBLIC group who passed any enumerable id — a DM attachment
 *   between two other people, a post attachment in a SECRET group — would
 *   have `referencedAndVisible(null)` become true for that upload, so
 *   `GET /api/v1/media/{id}/full` starts serving it UNSIGNED, `immutable` and
 *   CDN-cacheable to the anonymous internet, with the emoji list handing out
 *   the URL. Ids are plain decimal.
 *
 * THREE CHECKS, IN THIS ORDER, and each rejects a different caller:
 *
 *  1. `canWriteToScope("emoji", <group>)` — ruling R6's ONE authorization
 *     entry point for a scope, asked through the shared function rather than
 *     restated, so a later tightening reaches here. It is deliberately asked
 *     even though `canAddCustomEmoji` has already run: that predicate is the
 *     GROUP's own setting (`custom_emojis_who_can_add`), this one is the
 *     UPLOAD vocabulary's rule, and they are two different questions that
 *     happen to agree for an active member. A caller who cannot mint an
 *     `emoji`-scoped upload for this group must not be able to consume one.
 *  2. OWNERSHIP. Somebody else's file is never mountable, whatever its scope.
 *  3. `scopeAdmits`. The caller's OWN file, minted for a conversation or for
 *     another group, is refused — a file uploaded into a DM does not become
 *     public furniture because the same person uploaded it. `legacy` rows
 *     (everything predating the vocabulary) are accepted by `scopeAdmits`,
 *     identically to every other consumer, so a migrated file stays usable.
 *
 * Both failures report as `notOwned` on `uploadId`: the problem vocabulary is
 * CLOSED (§1.1) and has no code for "right owner, wrong purpose". The message
 * separates them for a human; the 422 is the same either way.
 */
async function requireUsableEmojiUpload(
  ctx: DataContext,
  /**
   * `field`: what the client sent, for the 422's `fields[].path`. A copy made
   * from `fromEmojiId` is reported against that, not an `uploadId` it never
   * sent.
   */
  input: { uploadId: number; userId: number; groupId: number; field?: "uploadId" | "fromEmojiId" },
): Promise<void> {
  if (!(await canWriteToScope(ctx, "emoji", input.groupId))) {
    throw new Problem("forbidden", {
      message: t(uploadMessages).cannotUseFilesInGroup,
    });
  }

  const upload = await uploadsRepo.findById(ctx, input.uploadId);
  if (!upload || upload.userId !== input.userId) {
    throw new Problem("validationFailed", {
      message: t(uploadMessages).emojiUploadNotOwned,
      fields: [
        {
          path: input.field ?? "uploadId",
          code: "notOwned",
          message: t(uploadMessages).emojiFileNotOwned,
        },
      ],
    });
  }
  if (!scopeAdmits(upload, { scope: "emoji", target: input.groupId })) {
    throw new Problem("validationFailed", {
      message: t(uploadMessages).notUploadedAsEmoji,
      fields: [
        {
          path: input.field ?? "uploadId",
          code: "notOwned",
          message: t(uploadMessages).notUploadedAsEmoji,
        },
      ],
    });
  }

  /**
   * WHAT THE FILE IS. `POST /uploads` admits anything a post may carry — a
   * 10 MB photo, a video — because the scope says where a file may be
   * mounted, not what it is for. An emoji is drawn at 16–28px in every reaction
   * pill and picker cell, so this is the one place the ceiling is enforced;
   * the client checks the same two rules before it sends, to skip the round
   * trip, and must not be the only gate. `content_type` is NULL on migrated
   * rows, so the extension answers for those.
   */
  const isImage =
    upload.contentType != null
      ? upload.contentType.startsWith("image/")
      : IMAGE_EXTENSIONS.has((upload.extension ?? "").toLowerCase());
  if (!isImage) {
    throw new Problem("validationFailed", {
      message: t(uploadMessages).emojiMustBeImage,
      fields: [
        {
          path: input.field ?? "uploadId",
          code: "validationFailed",
          message: t(uploadMessages).emojiMustBeImage,
        },
      ],
    });
  }
  if (upload.filesize > MAX_EMOJI_BYTES) {
    throw new Problem("validationFailed", {
      message: t(uploadMessages).emojiTooLarge,
      fields: [
        {
          path: input.field ?? "uploadId",
          code: "validationFailed",
          message: t(uploadMessages).emojiTooLarge,
        },
      ],
    });
  }
}

/**
 * A new upload row, for `{emoji, groupId}`, of the picture behind one of the
 * caller's own emoji (OSO-1530). 422 on `fromEmojiId` for anybody else's emoji
 * and for one in a group the caller can no longer see, one answer for both.
 * The scope gate is asked FIRST, so a caller who may not mint an emoji upload
 * here never gets a row written.
 */
async function copyOwnEmojiUpload(
  ctx: DataContext,
  input: { fromEmojiId: number; userId: number; groupId: number },
): Promise<number> {
  if (!(await canWriteToScope(ctx, "emoji", input.groupId))) {
    throw new Problem("forbidden", {
      message: t(uploadMessages).cannotUseFilesInGroup,
    });
  }
  const source = await reactionsRepo.findOwnEmojiUpload(ctx, input.fromEmojiId, input.userId);
  const upload = source ? await uploadsRepo.findById(ctx, source.uploadId) : null;
  if (!upload) {
    throw new Problem("validationFailed", {
      message: t(uploadMessages).emojiSourceNotFound,
      fields: [
        {
          path: "fromEmojiId",
          code: "notOwned",
          message: t(uploadMessages).emojiSourceNotFound,
        },
      ],
    });
  }
  const copy = await uploadsRepo.copyUpload(ctx, upload, {
    userId: input.userId,
    scopeType: "emoji",
    scopeId: input.groupId,
  });
  return copy.id;
}

/**
 * Mirrored by `next-app/lib/emoji/upload.ts`; change both. A safety ceiling,
 * not a quality one: every emoji is SERVED at the 144 px `emoji` variant
 * (`EMOJI_VARIANT`), so what a client downloads no longer grows with this.
 */
const MAX_EMOJI_BYTES = 2 * 1024 * 1024;

/**
 * `?groups=1,2` -> `[1, 2]`.
 *
 * OMITTED MEANS THE EMPTY SET, not "all of them": the picker asks for standard
 * emoji only before its shared groups have loaded, and defaulting to every
 * group the viewer belongs to would answer a question nobody asked with data
 * from groups the picker is not showing.
 *
 * A malformed entry is DROPPED rather than a 400 — the parameter is a filter,
 * and `?groups=` from a client that had nothing to put there must not be an
 * error. An id naming a group the viewer cannot see contributes nothing,
 * because `customEmojiMap` applies `groupVisible`.
 */
function parseGroupSet(raw: string | undefined): number[] {
  if (!raw) return [];
  const ids = raw
    .split(",")
    .map((part) => Number(part.trim()))
    .filter((n) => Number.isInteger(n) && n > 0);
  return [...new Set(ids)].slice(0, 50);
}

/**
 * `Idempotency-Key` when the caller sent one, `null` otherwise.
 *
 * `requireIdempotencyKey` is the D13 path and answers 400 for an absent
 * header; custom emoji are not on D13's list, so the header is honoured when
 * present and not demanded. The length bound is the same one, because a key
 * short enough to collide is worse than no key.
 */
function idempotencyKeyIfPresent(raw: string | string[] | undefined): string | null {
  const key = (Array.isArray(raw) ? raw[0] : raw)?.trim() ?? "";
  if (key.length === 0) return null;
  if (key.length < 8 || key.length > 255) {
    throw new Problem("badRequest", {
      message: t(httpMessages).idempotencyKeyLength(8, 255),
    });
  }
  return key;
}

import { z } from "zod";
import { entityId, timestamp } from "./common.ts";
import { UserSummarySchema } from "./user.ts";

/**
 * Custom emoji, on the wire — spec §2.7.
 *
 * A group's own emoji: `:gnf_logo:` typed into a composer, and the extra rows
 * in the reaction picker. Four operations (§2.7 #62-#65), and three of them
 * change shape from `/theta/*`.
 *
 * QR10 COLLAPSES HERE. The legacy serializer emitted a bespoke
 * `{id, username, display_name}` for the creator — the fourth spelling of "a
 * person" in that contract — with an id-0 placeholder when the creator's
 * account was gone. There is ONE user stanza now (`UserSummarySchema`, O-21:
 * `{id, name, avatar}`), built by `userSummary()`, and a deleted creator is
 * `null`. `custom_emojis.created_by_id` is `ON DELETE SET NULL`, so `null` is
 * the truth the column already stores; the placeholder was an invention that
 * every consumer had to recognise.
 */

/** D11 per emoji: `delete` is the predicate `DELETE …/{shortcode}` enforces. */
export const CustomEmojiCapabilitiesSchema = z
  .object({ delete: z.boolean() })
  .meta({ id: "CustomEmojiCapabilities" });

export const CustomEmojiSchema = z
  .object({
    id: entityId("customEmoji"),
    /**
     * The name, without colons. Lowercase ascii, 2-50 characters — the same
     * rule `custom_emojis_shortcode_format` enforces in the database, so the
     * contract and the constraint cannot disagree.
     *
     * IT IS ALSO THE ADDRESS: `DELETE /groups/{ref}/emojis/{shortcode}`. The
     * row id is still published because the picker keys its list on it and
     * because an id is what every other resource in this contract is
     * identified by; the SHORTCODE is what the group's members actually type,
     * and it is unique per group.
     */
    shortcode: z.string(),
    /** The image, through the media endpoint that checks the viewer. */
    url: z.string(),
    /** The upload behind it, for a composer that wants to re-read the file. */
    uploadId: entityId("upload"),
    /** `null` when the creator's account is gone (D14), never a placeholder. */
    createdBy: UserSummarySchema.nullable(),
    createdAt: timestamp(),
    can: CustomEmojiCapabilitiesSchema,
  })
  .meta({ id: "CustomEmoji" });

/**
 * `GET /me/emojis` (OSO-1530): one of the viewer's own emoji, offered when
 * adding an emoji to another group. No `can` and no `createdBy`: it is always
 * the viewer's. Its `id` is what `POST /groups/{ref}/emojis` takes as
 * `fromEmojiId`.
 */
export const OwnEmojiSchema = z
  .object({
    id: entityId("customEmoji"),
    shortcode: z.string(),
    url: z.string(),
  })
  .meta({ id: "OwnEmoji" });

/**
 * `POST /groups/{ref}/emojis` (§2.7 #63).
 *
 * `uploadId`, not a `url` and not a multipart part: the image is uploaded
 * first through `POST /uploads` with `scope {"type":"emoji","id":<group>}`,
 * and this consumes it. That is what makes the ACL exist before the file is
 * referenced (§1.11).
 */
export const CreateCustomEmojiBodySchema = z
  .strictObject({
    shortcode: z.string().min(1).max(50),
    uploadId: entityId("upload").optional(),
    /**
     * OSO-1530: one of the caller's OWN emoji (from `GET /me/emojis`), whose
     * picture the server gives this group a new upload row for. Exactly one
     * of `uploadId` and `fromEmojiId`. No download and re-upload: a browser
     * cannot read a public-tier image back, since the media endpoint 302s it
     * to the CDN, which sends no CORS headers.
     */
    fromEmojiId: entityId("customEmoji").optional(),
  })
  .refine((b) => (b.uploadId == null) !== (b.fromEmojiId == null), {
    message: "Exactly one of uploadId and fromEmojiId",
    path: ["uploadId"],
  })
  .meta({ id: "CreateCustomEmoji" });

/**
 * `GET /groups/{ref}/emojis/{shortcode}` (§2.7 #65) — "is this name free?".
 *
 * THIS ROUTE DELIBERATELY DOES NOT 404 ON AN ABSENT SHORTCODE, and the spec
 * says why in the operation table: a 404 cannot express "collides with a
 * standard emoji". `conflict` is the reason, renamed from the legacy
 * `ShortcodeCheckResponse.reason` literals — `standard_conflict` -> `standard`,
 * `already_exists` -> `group` — because the prefix and suffix were carrying
 * the field's own name.
 */
export const ShortcodeAvailabilitySchema = z
  .object({
    /** Normalised (trimmed, lowercased), so the caller sees what was checked. */
    shortcode: z.string(),
    available: z.boolean(),
    /**
     * `null` when it is free. `"standard"` when a standard emoji already
     * answers to it (QR12's curated list, published by `GET /meta` as
     * `reservedEmojiShortcodes`). `"group"` when this group has already used
     * it. `"invalid"` when it is not a well-formed shortcode at all — the
     * legacy check answered 422 for that and the composer showed a generic
     * error, which is a worse live-validation experience than saying so.
     */
    conflict: z.enum(["standard", "group", "invalid"]).nullable(),
  })
  .meta({ id: "ShortcodeAvailability" });

export type CustomEmoji = z.infer<typeof CustomEmojiSchema>;

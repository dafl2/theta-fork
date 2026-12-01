import { z } from "zod";
import type { Block, Inline } from "../lib/body-blocks.ts";
import { entityId } from "./common.ts";

/**
 * THE BODY AS BLOCKS — OSO-777. The shape `src/lib/body-blocks.ts` emits from
 * the markdown-it token stream at write time; that file says what each type
 * comes from and what it deliberately is not (never raw HTML).
 *
 * THE CLIENT RULE, and the reason a new type is not a breaking change: render
 * what you know, skip an unknown `type` — keeping the text of its `content`
 * if it has one — and never throw. `bodyFormat` bumps only when an EXISTING
 * type changes meaning.
 */
export const BODY_FORMAT = 1;

export const BodyInlineSchema: z.ZodType<Inline> = z
  .union([
    z.object({ type: z.literal("text"), text: z.string() }),
    z.object({
      type: z.enum(["strong", "em", "strike", "underline"]),
      get content(): z.ZodArray<z.ZodType<Inline>> {
        return z.array(BodyInlineSchema);
      },
    }),
    z.object({ type: z.literal("code"), text: z.string() }),
    z.object({
      type: z.literal("link"),
      /** http(s), mailto, or a site-relative path starting with one `/` (`/profil/42`) — nothing else. */
      href: z.string(),
      get content(): z.ZodArray<z.ZodType<Inline>> {
        return z.array(BodyInlineSchema);
      },
    }),
    z.object({
      type: z.literal("mention"),
      /** `null` is the group-wide `@alle` (OSO-681). */
      userId: entityId("user").nullable(),
      /** The name as it was shown when written; the client prefixes the `@`. */
      name: z.string(),
    }),
    z.object({
      type: z.literal("emoji"),
      /** Without colons. A group CUSTOM emoji; Unicode emoji are `text`. */
      shortcode: z.string(),
      url: z.string(),
    }),
    z.object({ type: z.literal("break") }),
  ])
  .meta({ id: "BodyInline" });

export const BodyBlockSchema: z.ZodType<Block> = z
  .union([
    z.object({
      type: z.literal("paragraph"),
      get content(): z.ZodArray<z.ZodType<Inline>> {
        return z.array(BodyInlineSchema);
      },
    }),
    z.object({
      type: z.literal("heading"),
      level: z.number().int().min(1).max(6),
      get content(): z.ZodArray<z.ZodType<Inline>> {
        return z.array(BodyInlineSchema);
      },
    }),
    z.object({
      type: z.literal("list"),
      ordered: z.boolean(),
      /** Only on an ordered list that does not start at 1. */
      start: z.number().int().optional(),
      /** One array of blocks per item. */
      get items(): z.ZodArray<z.ZodArray<z.ZodType<Block>>> {
        return z.array(z.array(BodyBlockSchema));
      },
    }),
    z.object({
      type: z.literal("blockquote"),
      get blocks(): z.ZodArray<z.ZodType<Block>> {
        return z.array(BodyBlockSchema);
      },
    }),
    z.object({ type: z.literal("code"), lang: z.string().nullable(), text: z.string() }),
    z.object({ type: z.literal("rule") }),
    /** A markdown image, lifted out of its paragraph. Attachments are NOT here — they are `attachments`. */
    z.object({
      type: z.literal("image"),
      /** http(s) or a site-relative path. */
      src: z.string(),
      alt: z.string(),
      /** Present when the image is a link's content — a clickable picture. Same URL rule as `link.href`. */
      href: z.string().optional(),
    }),
  ])
  .meta({ id: "BodyBlock" });

/**
 * The two fields every post, comment and message carries beside `bodyHtml`.
 * `bodyBlocks` is `null` only for a row written before OSO-777 that the
 * backfill has not reached yet — fall back to `excerpt` (or `bodyHtml`).
 */
export const bodyBlockFields = {
  bodyFormat: z.literal(BODY_FORMAT),
  bodyBlocks: z.array(BodyBlockSchema).nullable(),
};

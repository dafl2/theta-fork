import type { DataContext } from "../../data/index.ts";
import { contentRepo } from "../../data/index.ts";
import type { Block } from "../../lib/body-blocks.ts";
import { renderBody } from "../../lib/markdown.ts";
import { resolveMentions } from "../content/mentions.ts";

/**
 * An event's description, rendered once at write time into `events.description_html`
 * — the same two steps a post body takes (`modules/content/write.ts`), so bold,
 * italic, underline and `@[id]` mentions come out the way they do in a post.
 *
 * ONE PARSE ANSWERS EVERY QUESTION: `html` is what the page draws, `blocks`
 * the same parse as data for the native app (OSO-838, the OSO-777 shape posts
 * carry as `bodyBlocks`), and `mentionUserIds` is who it names, from the same
 * resolved set — so the link on the page and the notification cannot
 * disagree. Only ids that resolved to a real, live account are in it.
 *
 * `null` in, `null` out (both renderings) and no mentions: a cleared
 * description leaves nothing behind. `@[alle]` is not offered by the event composer (`hideMentionAll`) and
 * typed by hand stays literal text, since nothing here resolves it.
 */
export async function renderEventDescription(
  ctx: DataContext,
  raw: string | null,
): Promise<{ html: string | null; blocks: Block[] | null; mentionUserIds: number[] }> {
  if (!raw) return { html: null, blocks: null, mentionUserIds: [] };
  const mentions = await resolveMentions(raw, {
    byIds: (ids) => contentRepo.lookupUserIds(ctx, ids),
  });
  const rendered = renderBody(raw, { mentions });
  return {
    html: rendered.bodyHtml,
    blocks: rendered.bodyBlocks,
    mentionUserIds: mentions.map((m) => m.id),
  };
}

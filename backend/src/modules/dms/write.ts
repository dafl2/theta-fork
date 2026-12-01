import { dmsRepo } from "../../data/index.ts";
import type { DataContext } from "../../data/context.ts";
import { resolveMentions } from "../content/mentions.ts";
import { renderBody, type RenderedBody } from "../../lib/markdown.ts";
import { matchAddressedBot } from "../llm-bot/address.ts";

/**
 * `body_raw` -> `body_html`, with mentions and custom emoji resolved at write
 * time.
 *
 * The same two-step every write path in the service uses (src/lib/markdown.ts).
 * A DM has no `post_mentions` table of its own, so only the rendering half
 * applies. Mentions are `@[id]` and only `@[id]` — the composer writes the id
 * form and ruling O-22 deleted the handle column, so a `@handle` typed into a
 * DM is prose (see src/modules/content/mentions.ts).
 *
 * `others` is who the shortcodes are resolved against, and it is passed in
 * rather than looked up because the two ORIGINAL callers (a new conversation's
 * first message, and a reply into an existing one) hold it at different
 * moments — the first message is rendered BEFORE the row exists, so there
 * are no participants to read yet — and `modules/llm-bot/job.ts`'s bot reply
 * is a third caller with the same shape: it already has the conversation's
 * other participant from its own lookup. `dmsRepo.sharedCustomEmoji` is the
 * one rule for both (and for reactions); see its header for why a DM's
 * vocabulary is the participants' shared groups and nothing else.
 *
 * MOVED HERE FROM `routes/v1/conversations.ts` (was a private `renderBody`)
 * so a non-route caller — a background job — can reach it without importing
 * a route file, the first instance of that pattern in this codebase.
 */
export async function renderMessageBody(
  ctx: DataContext,
  raw: string,
  others: number[],
): Promise<{ bodyRaw: string } & RenderedBody> {
  const mentioned = await resolveMentions(raw, {
    byIds: (ids) => dmsRepo.findUsersByIds(ctx, ids),
  });
  const customEmoji = await dmsRepo.sharedCustomEmoji(ctx, others);
  const botAddressLength = await addressedBotLength(ctx, raw, others);
  return {
    bodyRaw: raw,
    ...renderBody(raw, {
      mentions: mentioned,
      ...(customEmoji.size > 0 ? { customEmoji } : {}),
      ...(botAddressLength ? { botAddressLength } : {}),
    }),
  };
}

/**
 * How many characters of `raw` are a "Kære <navn>" to a bot in the room, so
 * readers see the greeting styled the way the writer saw it in the composer
 * — `null` when it is not one. THE COMPOSER'S CONDITION EXACTLY: only in a
 * group conversation (two or more others; in a 1:1 with a bot every message
 * is answered and there is no keyword to show), and only a bot among the
 * OTHERS, so a bot's own reply is never styled.
 */
async function addressedBotLength(
  ctx: DataContext,
  raw: string,
  others: number[],
): Promise<number | null> {
  if (others.length < 2) return null;
  const bots = (await dmsRepo.findUsersByIds(ctx, others))
    .filter((u) => u.isBot)
    .map((u) => ({ userId: u.id, name: u.name }));
  if (bots.length === 0) return null;
  return matchAddressedBot(raw, bots)?.length ?? null;
}

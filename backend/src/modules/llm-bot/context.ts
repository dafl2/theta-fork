import { contentRepo, dmsRepo } from "../../data/index.ts";
import type { DataContext } from "../../data/index.ts";
import type { ChatMessage } from "./client.ts";

/**
 * Reply-chain / DM-history character budget — an APPROXIMATION of the
 * model's context window (characters, not tokens: this harness has no
 * tokenizer of its own, and a conservative character budget is the cheap
 * proxy every other request-shaping decision in this module already makes).
 * No number was set by the decisions this feature came out of; capping by
 * character budget rather than only by message count is the point — a long
 * thread's `body_raw` lengths alone could blow a real budget well before a
 * "reasonable" message count.
 */
const MAX_CONTEXT_CHARS = 12_000;
/** How many of a conversation's most recent messages are even fetched, before the character budget trims further. */
const MAX_DM_MESSAGES = 40;
/**
 * The same fetch bound for the bot's own earlier turns in a feed thread, and
 * the same reasoning: the character budget below decides what actually
 * survives, this only keeps a thread the bot has answered fifty times from
 * reading fifty bodies to throw most of them away.
 */
const MAX_THREAD_BOT_TURNS = 40;

interface RawTurn {
  authorId: number | null;
  authorName: string | null;
  authorIsBot: boolean;
  /**
   * Feed turns only — a DM has no anonymity to hide. `contentRepo`
   * `replyChainForBot` has already dropped the name and the id by the time
   * this is `true`; this flag only decides what to call the person instead.
   */
  isAnonymous?: boolean;
  bodyRaw: string;
}

/**
 * Drop from the OLDEST end until what remains fits the budget — keep what
 * the bot was just asked, not the start of a long thread. Always keeps at
 * least the LAST turn, even if it alone exceeds the budget: an empty
 * history is a worse answer than one truncated turn.
 */
function truncateFromOldest(turns: RawTurn[], maxChars: number): RawTurn[] {
  const kept = [...turns];
  let total = kept.reduce((sum, t) => sum + t.bodyRaw.length, 0);
  while (total > maxChars && kept.length > 1) {
    const dropped = kept.shift();
    if (!dropped) break;
    total -= dropped.bodyRaw.length;
  }
  return kept;
}

/**
 * A multi-party thread mapped onto the strict system/user/assistant chat
 * roles: the bot's OWN past turns become `assistant` messages (so the model
 * recognises them as its own rather than replying to itself as a stranger),
 * and everyone else's become `user` messages prefixed with who said it —
 * there is no `role` for "a third person", so the name has to travel in the
 * content.
 */
function toHistory(turns: RawTurn[], botUserId: number): ChatMessage[] {
  return turns.map((turn) =>
    turn.authorId === botUserId
      ? { role: "assistant", content: turn.bodyRaw }
      : { role: "user", content: `${speakerName(turn)}: ${turn.bodyRaw}` },
  );
}

/**
 * "Anonym" is the word the whole product uses for an author it will not name
 * (`PostCard.tsx`, `CommentItem.tsx`, `ImageLightbox.tsx`), so it is the word
 * the model gets too — and the one it will echo back into a reply the group
 * then reads. "Ukendt bruger" stays for the different fact it always stood
 * for: a signed post whose author row is gone.
 */
function speakerName(turn: RawTurn): string {
  if (turn.isAnonymous) return "Anonym";
  return turn.authorName ?? "Ukendt bruger";
}

/**
 * THE FEED-REPLY CASE: the ancestor chain of the post that mentioned the bot,
 * AND the bot's own earlier turns elsewhere in the same thread (OSO-595).
 *
 * The chain alone is one branch of a tree. A new top-level comment under a
 * post therefore has only the root post above it, so the bot could not see the
 * answer it gave in a sibling branch a minute earlier — and introduced itself
 * from scratch in every new comment thread under the same post. It was not a
 * prompt problem: no wording can make a model remember what it was never
 * shown. This is a SCOPING decision, and it is made here rather than in
 * `persona.ts`.
 *
 * MERGED CHRONOLOGICALLY, not appended. Both reads come back oldest-first, but
 * a sibling branch's turns interleave with the chain in time, and a transcript
 * that jumps backwards reads as a different conversation.
 *
 * NO WIDER BUDGET. `MAX_CONTEXT_CHARS` is unchanged and
 * `truncateFromOldest` still decides what fits, which gives the priority for
 * free: the oldest background goes first and what the bot was JUST asked — the
 * end of the chain — is what survives.
 *
 * AN EMPTY CHAIN SHORT-CIRCUITS. It means the mentioning post is not readable
 * from here (deleted, held, or in another group), which is what `job.ts` reads
 * as "no history, no reply". Widening the context must not turn that into a
 * reply built out of the rest of the thread.
 */
/**
 * The mentioning post's author facts, read off the same chain the history is
 * built from (OSO-678's leading @-tag) — no second read at write time.
 * `authorId` is already `null` for an anonymous turn (`replyChainForBot`
 * redacts it in the SQL); `isAnonymous` says why it is null.
 */
export interface ReplyTarget {
  authorId: number | null;
  authorIsBot: boolean;
  isAnonymous: boolean;
}

export interface FeedReplyContext {
  history: ChatMessage[];
  /** `null` only when the whole chain is unreadable — and then `history` is empty and nothing is posted at all. */
  replyTarget: ReplyTarget | null;
}

export async function replyChainHistory(
  ctx: DataContext,
  input: { postId: number; groupId: number; botUserId: number },
): Promise<FeedReplyContext> {
  const chain = await contentRepo.replyChainForBot(ctx, {
    postId: input.postId,
    groupId: input.groupId,
  });
  if (chain.length === 0) return { history: [], replyTarget: null };

  // `replyChainForBot` orders by depth DESC, so the LAST row is depth 0 —
  // the mentioning post itself, the turn the reply answers.
  const mentioning = chain[chain.length - 1]!;
  const replyTarget: ReplyTarget = {
    authorId: mentioning.authorId,
    authorIsBot: mentioning.authorIsBot,
    isAnonymous: mentioning.isAnonymous === true,
  };

  const earlier = await contentRepo.threadBotTurnsForBot(ctx, {
    postId: input.postId,
    groupId: input.groupId,
    botUserId: input.botUserId,
    limit: MAX_THREAD_BOT_TURNS,
  });

  const merged = [...earlier, ...chain].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime(),
  );
  return {
    history: toHistory(truncateFromOldest(merged, MAX_CONTEXT_CHARS), input.botUserId),
    replyTarget,
  };
}

/** The DM-reply case: the conversation's recent messages. */
export async function dmHistory(
  ctx: DataContext,
  input: { conversationId: number; botUserId: number },
): Promise<ChatMessage[]> {
  const recent = await dmsRepo.recentMessagesForBot(ctx, input.conversationId, {
    limit: MAX_DM_MESSAGES,
  });
  return toHistory(truncateFromOldest(recent, MAX_CONTEXT_CHARS), input.botUserId);
}

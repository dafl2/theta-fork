import { z } from "zod";
import { withData } from "../../data/context.ts";
import {
  botsRepo,
  botTracesRepo,
  contentRepo,
  dmsRepo,
  groupFeaturesRepo,
  groupsRepo,
} from "../../data/index.ts";
import type { DataContext } from "../../data/index.ts";
import { composePost } from "../content/write.ts";
import { publishPost } from "../content/publish.ts";
import { renderMessageBody } from "../dms/write.ts";
import { publishMessage } from "../dms/publish.ts";
import { replyChainHistory, dmHistory, type ReplyTarget } from "./context.ts";
import { LlmError, type ChatMessage } from "./client.ts";
import { runToolLoop, LlmCallFailed, ToolLoopExhausted, type DataRunner } from "./loop.ts";
import { assemblePrompt, type Surface } from "./persona.ts";
import { withinBotReplyBudget } from "./rate-limit.ts";

/**
 * ============================================================================
 * THE BOT REPLY JOB — `theta.bot-reply`
 * ============================================================================
 *
 * ONE job type, a discriminated payload, not two — the shared spine (budget
 * check, load persona, build the prompt, run the tool loop, write the reply,
 * fall back on failure) is identical between a feed mention and a DM
 * message; only "where does context come from" and "where does the reply
 * get written" differ, which is cheap to branch on inside one handler.
 *
 * ONE VIEWER, `{id: botUserId, isStaff: false}` — the bot's own, for both
 * reads (context, tool calls) and the write (the reply itself). See
 * `discovery/broadcast-job.ts` for the precedent of posting as a synthetic
 * viewer with no session.
 *
 * THREE TRANSACTIONS, NOT ONE, and the model calls happen between them.
 * Everything the reply needs is read in the first; the tool loop opens a
 * short one per tool call (`DataRunner`); the reply and its trace are written
 * together in the last, which is the pair that has to be atomic. It was one
 * transaction spanning the whole loop, which held a pooled connection
 * idle-in-transaction for as long as the provider took to answer — see
 * `loop.ts#DataRunner` for what that cost.
 *
 * `retryLimit: 0` is set at every `enqueue(QUEUES.botReply, ...)` call site
 * (`modules/content/publish.ts`, `modules/dms/publish.ts`), not here — pg-boss
 * has no per-job override, only per-`send`.
 */

const botReplyJobSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("feed"),
    groupId: z.number(),
    botUserId: z.number(),
    mentioningPostId: z.number(),
  }),
  z.object({
    kind: z.literal("dm"),
    conversationId: z.number(),
    botUserId: z.number(),
    triggeringMessageId: z.number(),
  }),
]);

type BotReplyPayload = z.infer<typeof botReplyJobSchema>;

const FALLBACK_REPLY =
  "Beklager, der gik noget galt, da jeg forsøgte at svare. Prøv gerne igen.";

/**
 * Everything the reply needs, read in one transaction before any model call.
 * `null` means DO NOT REPLY AT ALL — every refusal below is silent, because
 * none of them is a failure a member should be told about.
 */
interface PreparedReply {
  groupId: number;
  systemPrompt: string;
  history: ChatMessage[];
  /**
   * OSO-678: the user the reply's leading `@[id]` names, or `null` when
   * there is nobody to tag (a DM, an anonymous or deleted author, a bot).
   * Decided here, off the chain the history is already built from; the
   * write transaction re-checks it after the model loop
   * (`confirmReplyTagTarget`) before applying the tag.
   */
  replyTagUserId: number | null;
}

async function prepareReply(
  ctx: DataContext,
  payload: BotReplyPayload,
): Promise<PreparedReply | null> {
  if (!(await withinBotReplyBudget(ctx))) return null; // silent skip — see rate-limit.ts

  const bot = await botsRepo.findGroupBotByUserId(ctx, payload.botUserId);
  // Disabled or deleted between enqueue and now — nothing to answer with.
  if (!bot || !bot.enabled) return null;

  /**
   * AND THE EXPERIMENT ITSELF, CHECKED HERE AND NOT AT THE TRIGGER.
   *
   * `modules/bots/gate.ts` guards the six configuration routes, which is what
   * stops a bot being CREATED in a group nobody enabled — and that was the
   * only place the flag was read. So an operator who turned the experiment
   * off for a group that already had a running bot switched off nothing: the
   * bot kept answering every @mention and every DM, and because those same
   * six routes now 404 the group's admins had lost the one supported way to
   * disable it. The kill switch has to reach the thing it kills.
   *
   * IT BELONGS AT REPLY TIME rather than at either enqueue site. This one
   * check covers both triggers (a feed mention and a DM) where the enqueue
   * sites would need two; it runs under the bot's OWN viewer, which is a
   * member of the group and therefore always satisfies `group_features_read`,
   * where the DM trigger's viewer need not be; and it answers for the flag as
   * it is NOW, so a job already sitting in the queue when an operator flips
   * the switch is stopped too.
   */
  if (!(await groupFeaturesRepo.hasFeature(ctx, bot.groupId, "group_bots"))) return null;

  // The group is read here rather than threaded through the payload: the
  // payload is what was true when the job was ENQUEUED, and a group renamed
  // or made secret between then and now must be answered as it is at reply
  // time, not as it was.
  const group = await groupsRepo.findGroupById(ctx, bot.groupId);
  if (!group) return null; // Deleted between enqueue and now, like a disabled bot.

  let history: ChatMessage[];
  let replyTagUserId: number | null = null;
  if (payload.kind === "feed") {
    const feedContext = await replyChainHistory(ctx, {
      postId: payload.mentioningPostId,
      groupId: payload.groupId,
      botUserId: payload.botUserId,
    });
    history = feedContext.history;
    replyTagUserId = await feedReplyTagTarget(ctx, feedContext.replyTarget, payload);
  } else {
    history = await dmHistory(ctx, {
      conversationId: payload.conversationId,
      botUserId: payload.botUserId,
    });
  }

  /**
   * NO HISTORY, NO REPLY. The trigger is a post or a message that exists, so
   * an empty chain means it is not readable from here — deleted or held
   * between enqueue and now, or (before the enqueue sites learned to wait for
   * their caller's commit) not yet committed when the worker claimed the job.
   * Answering anyway means answering from the system prompt alone, which
   * reads as a confident non-sequitur under somebody's post.
   */
  if (history.length === 0) return null;

  /**
   * WHICH ROOM, read now rather than carried in the payload for the same
   * reason the group is: a third person added since the enqueue turns a
   * private exchange into a room, and the prompt's "nobody else reads along"
   * would be untrue. The trace keeps `payload.kind` — "dm" is still what
   * kind of reply it was.
   */
  const surface: Surface =
    payload.kind === "feed"
      ? "feed"
      : (await dmsRepo.seatedParticipantsForBot(ctx, payload.conversationId)).participantCount > 2
        ? "group-dm"
        : "dm";

  return {
    groupId: bot.groupId,
    systemPrompt: assemblePrompt(bot.personaText, surface, {
      name: group.name,
      description: group.description,
      baseLocation: group.baseLocation,
      privacyLevel: group.privacyLevel,
      parentName: group.parentName,
    }),
    history,
    replyTagUserId,
  };
}

/**
 * OSO-678: WHO THE REPLY'S LEADING @-TAG NAMES — the author of the post that
 * mentioned the bot, or `null` for every case where a tag would be wrong:
 *
 *   - an ANONYMOUS author: the `@[id]` token renders their real name — the
 *     exact leak `replyChainForBot`'s SQL redaction exists to stop (which is
 *     also why `authorId` is already null for them);
 *   - an author row that is GONE, or one `lookupUserIds` will not resolve
 *     (soft-deleted account, `deleted_at` set): the token would stay the
 *     LITERAL text `@[4711]` in the posted body, because `composePost` uses
 *     that same lookup and an unresolved id is left as-is;
 *   - a BOT author (its own earlier turn included): bots do not need tagging
 *     and must never tag each other into a loop.
 *
 * The skip is logged — replies exist either way, so the log is the only
 * place "why is this one untagged" can be answered from. The one branch
 * that is NOT logged is `target == null`: that is the empty-chain case, in
 * which no reply is posted at all (`prepareReply`'s "no history, no reply"),
 * and a log about an untagged reply that does not exist sends an operator
 * hunting for it.
 */
async function feedReplyTagTarget(
  ctx: DataContext,
  target: ReplyTarget | null,
  payload: { botUserId: number; mentioningPostId: number },
): Promise<number | null> {
  if (!target) return null;
  const skip = (reason: string): null =>
    logUntagged(payload.mentioningPostId, reason);
  if (target.isAnonymous) return skip("its author is anonymous");
  if (target.authorId == null) return skip("its author's account is gone");
  if (target.authorId === payload.botUserId || target.authorIsBot) {
    return skip("its author is a bot");
  }
  const resolved = await contentRepo.lookupUserIds(ctx, [target.authorId]);
  if (resolved.length === 0) return skip("the mention would not resolve (author deleted)");
  return target.authorId;
}

function logUntagged(mentioningPostId: number, reason: string): null {
  console.log(`[theta-bot] reply to post ${mentioningPostId} opens untagged: ${reason}`);
  return null;
}

/**
 * THE PREPARE-TIME VERDICT, RE-CHECKED IN THE WRITE TRANSACTION. Between
 * `prepareReply` and here sits the model loop — seconds to minutes — and two
 * of the guards can flip in that window: a post ANONYMISED after the fact
 * must not get a reply that renders its author's real name into a
 * member-readable trace, and an account DELETED in the window would leave
 * the tag as the literal text `@[4711]`. One conditional read, only when a
 * tag is actually pending.
 */
async function confirmReplyTagTarget(
  ctx: DataContext,
  userId: number,
  mentioningPostId: number,
): Promise<number | null> {
  const skip = (reason: string): null => logUntagged(mentioningPostId, reason);
  const fresh = await contentRepo.findPostForWrite(ctx, mentioningPostId);
  if (!fresh) return skip("the mentioning post is no longer readable");
  if (fresh.isAnonymous) return skip("its author is anonymous now");
  if (fresh.authorId !== userId) return skip("its author changed since prepare");
  const resolved = await contentRepo.lookupUserIds(ctx, [userId]);
  if (resolved.length === 0) return skip("the mention would no longer resolve");
  return userId;
}

/**
 * A reply the model chose to OPEN with mention tokens of its own — usually
 * imitating its previous, already-tagged turns in the history, sometimes
 * with the WRONG id — loses them before the real tag is prepended: keeping
 * them would double-tag, or worse, mention-notify an unrelated user. Handles
 * markup-wrapped openers (`**@[15]**`), trimmed ones (`@[15|Lisa]`, OSO-1127)
 * and trailing `,`/`:`/`!` too.
 */
const LEADING_MENTION_TOKEN = /^\s*[*_~]{0,3}@\[\d+(?:\|[^\]\n]*)?\][*_~]{0,3}[,:!]?\s*/;

function stripLeadingMentionTokens(reply: string): string {
  let out = reply;
  while (LEADING_MENTION_TOKEN.test(out)) {
    out = out.replace(LEADING_MENTION_TOKEN, "");
  }
  return out;
}

export async function runBotReplyJob(data: Record<string, unknown>): Promise<void> {
  const payload = botReplyJobSchema.parse(data);
  const viewer = { id: payload.botUserId, isStaff: false };
  const runInData: DataRunner = (fn) => withData(viewer, fn);

  const prepared = await runInData((ctx) => prepareReply(ctx, payload));
  if (!prepared) return;

  let reply: string;
  let transcript: ChatMessage[] = [];
  let succeeded = true;
  try {
    const result = await runToolLoop(runInData, {
      systemPrompt: prepared.systemPrompt,
      history: prepared.history,
      groupId: prepared.groupId,
    });
    reply = result.content;
    transcript = result.transcript;
    // A tool-calling model that emits nothing but tool calls, forever, is
    // still a failure of the SAME kind as a network error — fall back the
    // same way rather than posting an empty reply.
    if (reply.trim() === "") throw new ToolLoopExhausted("empty final reply", transcript);
  } catch (err) {
    if (!(err instanceof LlmError) && !(err instanceof ToolLoopExhausted)) throw err;
    reply = FALLBACK_REPLY;
    succeeded = false;
    /**
     * SAY WHY, IN THE LOG AND IN THE TRACE. This branch is the only thing
     * standing between a member reading "noget gik galt" and anybody being
     * able to find out what went wrong. It used to do neither: the message
     * was dropped on the floor and the transcript replaced with `[]`, so a
     * refused request, a dropped socket and a malformed response all landed
     * as an empty trace and total silence in the worker's log.
     *
     * Both carriers keep the messages built before the failure —
     * `ToolLoopExhausted` from the loop giving up, `LlmCallFailed` from the
     * client throwing mid-loop. Only a client failure on the FIRST call has
     * nothing but the prompt to show, and that is itself the useful signal.
     */
    console.error(
      `[theta-bot] ${payload.kind} reply failed for bot ${payload.botUserId}` +
        ` in group ${prepared.groupId}: ${err.constructor.name}: ${err.message}`,
    );
    transcript =
      err instanceof ToolLoopExhausted || err instanceof LlmCallFailed ? err.transcript : [];
  }

  /**
   * THE REPLY IS POSTED FIRST, AND THE TRACE SECOND, because the trace now
   * names the reply and that id does not exist until the reply does. ONE
   * transaction for the pair, so it is still all-or-nothing — that is the
   * transaction the split above kept, and the only one that has to be.
   *
   * The fallback reply gets a trace exactly like a successful one: it is a
   * real post that a member can read, so it gets the transcript that
   * explains it — which for a fallback is the more interesting one.
   */
  await runInData(async (ctx) => {
    /**
     * OSO-678: THE REPLY OPENS BY @-TAGGING THE PERSON IT ANSWERS — the
     * canonical `@[id]` token, prepended HERE, deterministically, rather
     * than asked of the model (which forgets). In the WRITE transaction, so
     * the prepare-time verdict is re-checked after the model loop (see
     * `confirmReplyTagTarget`), and BEFORE the trace insert below, so the
     * stored transcript's final assistant turn stays byte-identical to the
     * posted body — nothing in the UI diffs them, so a drift would surface
     * first in a moderation dispute.
     *
     * ON ITS OWN LINE (`\n\n`), never inline: a reply that opens with
     * block-level markdown — a code fence, a heading, a list — is broken by
     * a same-line prefix (the fence inverts, the heading demotes). A
     * paragraph of its own is safe in front of anything.
     *
     * Only a SUCCESSFUL reply is tagged: name-tagging every member who
     * pinged the bot during a provider outage onto an apology is the tag at
     * its worst. Any mention tokens the model itself opened with are
     * stripped first — see `stripLeadingMentionTokens`.
     */
    if (payload.kind === "feed" && succeeded && prepared.replyTagUserId != null) {
      const tagUserId = await confirmReplyTagTarget(
        ctx,
        prepared.replyTagUserId,
        payload.mentioningPostId,
      );
      if (tagUserId != null) {
        reply = `@[${tagUserId}]\n\n${stripLeadingMentionTokens(reply)}`;
        const last = transcript[transcript.length - 1];
        if (last?.role === "assistant") {
          transcript = [...transcript.slice(0, -1), { ...last, content: reply }];
        }
      }
    }

    const link =
      payload.kind === "feed"
        ? {
            postId: await replyToFeedMention(ctx, {
              groupId: payload.groupId,
              botUserId: payload.botUserId,
              mentioningPostId: payload.mentioningPostId,
              reply,
            }),
          }
        : {
            messageId: await replyToDirectMessage(ctx, {
              conversationId: payload.conversationId,
              botUserId: payload.botUserId,
              triggeringMessageId: payload.triggeringMessageId,
              reply,
            }),
          };

    await botTracesRepo.insertBotTrace(ctx, {
      groupId: prepared.groupId,
      botUserId: payload.botUserId,
      kind: payload.kind,
      succeeded,
      transcript,
      ...link,
      // A DM transcript is the conversation's history: sealed under its key.
      ...(payload.kind === "dm" ? { conversationId: payload.conversationId } : {}),
    });
  });
}

/** Returns the new post's id — the trace written after this points at it. */
async function replyToFeedMention(
  ctx: DataContext,
  input: { groupId: number; botUserId: number; mentioningPostId: number; reply: string },
): Promise<number> {
  /**
   * THE ANSWER GOES WHERE THE QUESTION IS. In a group, that is the bot's own
   * group; in an event shared in it (2026-10-07), the event's discussion — the
   * same container and filing group as the post it answers.
   */
  const parent = await contentRepo.findPostForWrite(ctx, input.mentioningPostId);
  const groupId = parent?.containerType === "event" ? parent.groupId : input.groupId;
  const composed = await composePost(ctx, {
    raw: input.reply,
    title: null,
    allowAnonymous: false,
    groupId,
    pollSource: "rows",
  });

  const post = await contentRepo.insertPost(
    ctx,
    {
      groupId,
      ...(parent?.containerType === "event"
        ? { container: { type: "event" as const, id: parent.containerId } }
        : {}),
      parentId: input.mentioningPostId,
      authorId: input.botUserId,
      // OSO-568's field: the link whose preview card the AUTHOR closed. A bot
      // has no composer to close one in, so there is nothing it could have
      // dismissed — `null` is the fact, not a placeholder.
      dismissedLinkPreviewUrl: null,
      bodyRaw: composed.bodyRaw,
      bodyHtml: composed.bodyHtml,
      bodyBlocks: composed.bodyBlocks,
      title: null,
      isAnonymous: false,
      hidden: false,
    },
    composed.attachments,
    composed.mentionUserIds,
  );

  await publishPost(ctx, { postId: post.id, actorId: input.botUserId });
  return post.id;
}

async function replyToDirectMessage(
  ctx: DataContext,
  input: {
    conversationId: number;
    botUserId: number;
    triggeringMessageId: number;
    reply: string;
  },
): Promise<number> {
  const others = await dmsRepo.otherParticipantIds(ctx, input.conversationId);
  const rendered = await renderMessageBody(ctx, input.reply, others);

  const messageId = await dmsRepo.appendMessage(ctx, input.conversationId, input.botUserId, {
    ...rendered,
    replyToMessageId: input.triggeringMessageId,
  });

  await publishMessage(ctx, {
    messageId,
    conversationId: input.conversationId,
    authorId: input.botUserId,
  });
  return messageId;
}

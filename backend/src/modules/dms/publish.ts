import type { DataContext } from "../../data/index.ts";
import { dmsRepo } from "../../data/index.ts";
import { notifyDirectMessage } from "../notifications/producers.ts";
import { enqueue, QUEUES } from "../notifications/queue.ts";
import { botToReply } from "../llm-bot/address.ts";

/**
 * WHAT HAPPENS WHEN A MESSAGE BECOMES VISIBLE (OSO-490)
 *
 * The DM half of `modules/content/publish.ts`, and everything in that file's
 * header applies here: one writer for `published_at`, the claim and the
 * after-effect in one guarded statement, at-least-once delivery made safe by
 * the predicate rather than by a lock.
 *
 * SEPARATE FILE, NOT A SECOND BRANCH. A message's after-effect is a different
 * notification with a different audience, a different unread model and a
 * different repo; the only thing it shares with a post is the SHAPE of the
 * guard. Folding both into one function would mean a parameter that selects
 * which half of the body runs, which is two functions wearing one name.
 *
 * AND THE CONVERSATION'S CLOCK MOVES HERE TOO. `conversations.last_message_at`
 * is the inbox's sort key and its rendered timestamp, so `insertMessage` no
 * longer bumps it for a message that has to wait: bumping at insert floats the
 * recipient's row to the top with a fresh time and the PREVIOUS message's
 * excerpt under it. `claimMessageForPublish` stamps the column in the SAME
 * statement as `published_at`, from the same transaction clock — see its
 * header. A send with nothing pending publishes inline in the sending
 * transaction, so that path still bumps exactly once, just one statement later
 * than it used to.
 *
 * NO `created_at` REWRITE ARGUMENT TO MAKE HERE, but it is made anyway, for
 * the same reason as posts: a conversation is ordered by its last message and
 * a thread is paged by `(conversation_id, id)`. Moving `created_at` keeps the
 * message where the reader expects a just-arrived message to be. `seq` and
 * `id` are NOT touched — they are the conversation's ordering and its cursor
 * fingerprint, and a message that changed position mid-page would break paging
 * for everyone reading the thread.
 */

/**
 * Make a message visible and notify its recipients, exactly once.
 *
 * Returns `true` if THIS call published it.
 */
export async function publishMessage(
  ctx: DataContext,
  input: { messageId: number; conversationId: number; authorId: number },
): Promise<boolean> {
  const claimed = await dmsRepo.claimMessageForPublish(ctx, input.messageId);
  if (!claimed) return false;

  // Read once, for the notification's `participant_count` and the bot below.
  const seats = await dmsRepo.seatedParticipantsForBot(ctx, input.conversationId);

  await notifyDirectMessage(ctx, {
    conversationId: input.conversationId,
    messageId: input.messageId,
    authorId: input.authorId,
    // Read back from the row rather than taken as a parameter: when the
    // transcode job publishes this, minutes later, the author's request body
    // is long gone and the row is the only copy.
    bodyRaw: claimed.bodyRaw ?? "",
    participantCount: seats.participantCount,
  });

  /**
   * WHICH BOT, IF ANY, THIS MESSAGE IS FOR. In a strictly 1:1 conversation
   * with a bot, every message — no @mention needed there, unlike the feed
   * (decided: a DM is already a two-party conversation, requiring a mention
   * would feel broken). In a group DM, only a message that opens by
   * addressing the bot by name, "Kære <navn>" — a bot seated as a third
   * participant does not answer everything said in the room. Both rules are
   * `botToReply` in `modules/llm-bot/address.ts`, the one place they live.
   */
  const botPeerId = botToReply({
    participantCount: seats.participantCount,
    bots: seats.bots,
    authorId: input.authorId,
    bodyRaw: claimed.bodyRaw ?? "",
  });
  if (botPeerId) {
    /**
     * `startAfterSeconds: 2` — long enough for the caller's transaction to
     * commit, as notification pushes did before they moved to
     * `afterCommit` (`db/after-commit.ts`). `enqueue` is not transactional: it goes to
     * pg-boss on its own connection, so without the delay the worker can claim
     * this job before the message it names is committed, and the bot answers a
     * thread it cannot read yet. The job's own `history.length === 0` guard is
     * the backstop; this is what stops the race from happening in the first
     * place.
     */
    await enqueue(
      QUEUES.botReply,
      {
        kind: "dm",
        conversationId: input.conversationId,
        botUserId: botPeerId,
        triggeringMessageId: input.messageId,
      },
      { retryLimit: 0, startAfterSeconds: 2 },
    );
  }

  return true;
}

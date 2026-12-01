/**
 * "KÆRE HJÆLPEREN" — HOW A BOT IS ADDRESSED IN A GROUP DM
 *
 * A bot in a strictly 1:1 conversation answers every message: the room has
 * two seats and one of them is the bot, so everything said is said to it. A
 * bot seated in a GROUP DM must not do that — three people talking with a bot
 * in the room did not invite it into every exchange — so there it answers
 * only when a message opens by addressing it: `Kære <navn>`, the way a
 * letter opens, case-insensitive, with the name exactly as its group's
 * admins wrote it.
 *
 * NOT AN @MENTION ON PURPOSE. Bots are hidden from the member list and the
 * mention picker (a group's bot is not one of its members), so `@[id]` was
 * never going to reach one from a DM composer; and "Kære Hjælperen" is how a
 * person would address something by name in a message anyway. The composer
 * recognises the same opening and says so before the message is sent
 * (`next-app/lib/botAddress.ts` — the same rule, written twice because the
 * two projects share no source; keep them in step).
 *
 * THE BOUNDARY MATTERS. "Kære Hjælperens venner" is not addressed to
 * Hjælperen, and a bot called Bo must not answer a greeting to Bob — after
 * the name there has to be nothing, whitespace or punctuation, not another
 * letter or digit.
 */

export interface AddressableBot {
  userId: number;
  name: string | null;
}

/** `Kære` (any case), at least one whitespace, then the name. */
const OPENING = /^kære\s+/u;

/** What may follow the name: nothing, or anything that is not a letter/digit. */
const NAME_BOUNDARY = /[\p{L}\p{N}]/u;

export interface AddressedBotMatch {
  userId: number;
  /** Characters from the first non-whitespace one that make up "Kære <navn>". */
  length: number;
}

/**
 * The bot whose name the message opens with, and how long the greeting is,
 * or `null`. The length is what `renderMarkdown` wraps in the styled span so
 * a reader of the sent message sees the same words lit that the writer saw
 * in the composer.
 */
export function matchAddressedBot(
  bodyRaw: string,
  bots: readonly AddressableBot[],
): AddressedBotMatch | null {
  const text = bodyRaw.trimStart().toLocaleLowerCase("da");
  const opening = OPENING.exec(text);
  if (!opening) return null;
  const rest = text.slice(opening[0].length);

  for (const bot of bots) {
    const name = bot.name?.trim().toLocaleLowerCase("da");
    if (!name) continue;
    if (!rest.startsWith(name)) continue;
    const after = rest.charAt(name.length);
    if (after === "" || !NAME_BOUNDARY.test(after)) {
      return { userId: bot.userId, length: opening[0].length + name.length };
    }
  }
  return null;
}

/** The bot whose name the message opens with, or `null`. */
export function findAddressedBot(
  bodyRaw: string,
  bots: readonly AddressableBot[],
): number | null {
  return matchAddressedBot(bodyRaw, bots)?.userId ?? null;
}

/**
 * THE DM TRIGGER'S ONE DECISION: which bot, if any, a just-published message
 * is for. `participantCount` and `bots` are the conversation's seated (not
 * left) participants; `authorId` is who wrote the message, and a bot is never
 * an answer to its own message — that is what stops a bot's reply from
 * re-triggering it in a 1:1, and a bot greeting itself from looping in a
 * group DM.
 */
export function botToReply(input: {
  participantCount: number;
  bots: readonly AddressableBot[];
  authorId: number;
  bodyRaw: string;
}): number | null {
  const others = input.bots.filter((bot) => bot.userId !== input.authorId);
  if (input.participantCount === 2) return others[0]?.userId ?? null;
  return findAddressedBot(input.bodyRaw, others);
}

import { messengerImportRepo, notificationsRepo } from "../../data/index.ts";
import type { ImportedMessage } from "../../data/messenger-import.ts";
import { hashToken } from "../../auth/tokens.ts";
import { activeKeyId } from "../../crypto/keys.ts";
import { renderBody } from "../../lib/markdown.ts";
import { attachmentKindFor } from "../../lib/mime.ts";
import { reportError } from "../../sentry.ts";
import { ensureConversationKey } from "../../crypto/dm/keys.ts";
import { DmKeysUnavailableError } from "../../crypto/dm/errors.ts";
import { importItemRef, openNullable, UNREADABLE_TEXT } from "../dms/sealed.ts";
import { messengerClaimTokenFor } from "../auth/tokens.ts";

/**
 * COMMIT A MESSENGER IMPORT — the job behind `POST /messenger-imports/{id}/commit`
 * (OSO-1018). Here and not in the experiment's folder because it writes on the
 * system connection, which the chokepoint test allows only under
 * src/modules/notifications (see backend/src/experiments/README.md).
 *
 * ONE TRANSACTION. Either the whole thread lands or none of it does; the chat
 * row is locked for the duration, so a member writing "hej" while ten years
 * of history land waits a few seconds and then comes after it.
 *
 * INTO A CHAT ALREADY WRITTEN IN, TOO (spec decision 11, amended 2026-10-20):
 * the history lands among the chat's own messages, each at its moment.
 *
 * SILENT BY CONSTRUCTION (spec decision 9). Nothing here calls a producer:
 * the rows are written directly, published at their historic time, and every
 * seat is marked read through the last of them.
 *
 * THE IDS ARE HISTORIC. A thread pages and places its unread divider on id
 * order (`timeOrderedPk`), so an imported message gets the id it would have had
 * if it had been sent through Theta at that moment — `gen_time_public_id`'s
 * formula, computed here for a past instant. Two messages in one millisecond
 * take consecutive ticks; an id some other message already has (the same chat
 * imported into two groups) is stepped past.
 *
 * A FAILURE IS FINAL, A CRASH IS NOT. An error marks the import `failed` with
 * a reason the admin's page shows, and they can discard it and try again. A
 * worker that dies mid-commit rolls the transaction back and leaves the row
 * `committing`, which pg-boss's retry picks up (the route enqueues with
 * retries; a run that finds anything but `committing` does nothing), and the
 * nightly purge settles one that is still stuck after two hours.
 *
 * A MESSAGE THAT WOULD BE EMPTY IS LEFT OUT — one whose only file never
 * arrived, was left out, or failed to transcode. A blank bubble is what the
 * send route refuses (`bodyEmpty`), and an import must not be the way round it.
 */

const EPOCH_2000 = Date.UTC(2000, 0, 1);
const ID_BASE = 100_000_000_000_000;
const BATCH = 500;

/** `gen_time_public_id` (drizzle/0076) for a given instant, tick 0. */
export function timeOrderedIdAt(ms: number): number {
  return ID_BASE + (ms - EPOCH_2000) * 100;
}

/** Strictly rising ids for instants in ascending order, stepping past `taken`. */
export function allocateIds(instants: number[], taken: ReadonlySet<number> = new Set()): number[] {
  const ids: number[] = [];
  let prev = 0;
  for (const ms of instants) {
    let id = Math.max(timeOrderedIdAt(ms), prev + 1);
    while (taken.has(id)) id++;
    ids.push(id);
    prev = id;
  }
  return ids;
}

/**
 * `allocateIds`, stepping past ids the table already holds — the same thread
 * imported into another group lands on the same instants. EVERY ID FOUND TAKEN
 * STAYS TAKEN: a set rebuilt each round forgot the first collisions and stepped
 * back onto them, so a third import of one thread flipped between two taken
 * ids until it gave up.
 */
export async function allocateFreeIds(
  instants: number[],
  takenOf: (ids: number[]) => Promise<Iterable<number>>,
): Promise<number[]> {
  const taken = new Set<number>();
  let ids = allocateIds(instants);
  for (let round = 0; ; round++) {
    let found = 0;
    for (let i = 0; i < ids.length; i += 5000) {
      for (const id of await takenOf(ids.slice(i, i + 5000))) {
        taken.add(id);
        found++;
      }
    }
    if (found === 0) return ids;
    if (round > 10) throw new Error("could not allocate message ids");
    ids = allocateIds(instants, taken);
  }
}

export async function runMessengerImportJob(data: { importId: number }): Promise<{ status: string }> {
  const importId = Number(data.importId);
  try {
    return await notificationsRepo.withSystemData(async (ctx) => {
      const imp = await messengerImportRepo.importForJob(ctx, importId);
      if (!imp || imp.status !== "committing") return { status: "skipped" };

      // THE CHAT'S KEY, BEFORE ITS ROW IS LOCKED (`ensureConversationKey`):
      // the messages are sealed under it as every message is (DM spec §2), and
      // the staged text was sealed under it too.
      const key = await ensureConversationKey(ctx, imp.conversationId);

      const chat = await messengerImportRepo.chatForJob(ctx, imp.conversationId);
      if (!chat) throw new ImportFailure("Gruppechatten findes ikke længere.");

      const media = await messengerImportRepo.readyMediaForJob(ctx, importId);
      const items = (await messengerImportRepo.itemsForJob(ctx, importId))
        .map((item) => {
          const body = openNullable(key, importItemRef(importId, item.idx, imp.conversationId), item.body);
          // A staged text that will not open is a failure to report, not a
          // placeholder to import as somebody's words.
          if (item.body != null && body === UNREADABLE_TEXT) {
            throw new ImportFailure("Beskederne kunne ikke læses. Kassér importen og prøv igen.");
          }
          return { ...item, body };
        })
        .map((item) => ({
          item,
          attachments: item.media.flatMap((m) => {
            const upload = media.get(m.path);
            return upload ? [{ uploadId: upload.uploadId, kind: attachmentKindFor(upload), bytes: upload.filesize }] : [];
          }),
        }))
        .filter(({ item, attachments }) => attachments.length > 0 || (item.body ?? "").trim() !== "");
      if (items.length === 0) throw new ImportFailure("Der er ingen beskeder at importere.");

      const instants = items.map(({ item }) => item.sentAt.getTime());
      const ids = await allocateFreeIds(instants, (batch) => messengerImportRepo.takenMessageIdsForJob(ctx, batch));

      // `seq` continues the chat's counter, which an undone import leaves where it was.
      const seqBase = chat.messageCount;
      let mediaCount = 0;
      let mediaBytes = 0;
      let rows: ImportedMessage[] = [];
      for (const [n, { item, attachments }] of items.entries()) {
        mediaCount += attachments.length;
        mediaBytes += attachments.reduce((sum, a) => sum + a.bytes, 0);
        const raw = item.body ?? "";
        rows.push({
          id: ids[n]!,
          seq: seqBase + n + 1,
          sentAt: item.sentAt,
          authorName: item.authorName,
          bodyRaw: raw,
          ...renderBody(raw),
          attachments: attachments.map(({ uploadId, kind }) => ({ uploadId, kind })),
          idx: item.idx,
        });
        if (rows.length === BATCH) {
          await messengerImportRepo.insertImportedForJob(ctx, imp, rows, key);
          rows = [];
        }
      }
      await messengerImportRepo.insertImportedForJob(ctx, imp, rows, key);
      // Written in already: the history lands among those messages by its ids,
      // and `seq` must follow the same order (`renumberChatForJob`).
      if (seqBase > 0) await messengerImportRepo.renumberChatForJob(ctx, imp.conversationId, seqBase + items.length);

      for (const author of await messengerImportRepo.authorsForJob(ctx, importId)) {
        // Mapped on the draft, but no longer an active member by the commit:
        // their messages must not be owned by somebody outside the chat, and
        // the name gets a link like any unmapped one — the same rule
        // re-mapping after the fact (`app_messenger_remap`) applies.
        const stillMember =
          author.userId != null && (await messengerImportRepo.isActiveMember(ctx, imp.groupId, author.userId));
        if (author.userId != null && stillMember) {
          await messengerImportRepo.reassignForJob(ctx, author.id, author.userId);
        } else {
          if (author.userId != null) await messengerImportRepo.unmapAuthorForJob(ctx, author.id);
          const kid = activeKeyId();
          await messengerImportRepo.setClaimTokenForJob(ctx, author.id, {
            hash: hashToken(messengerClaimTokenFor(author.id, 0, kid)),
            kid,
          });
        }
      }

      const last = items.length - 1;
      await messengerImportRepo.finishImportForJob(
        ctx,
        imp,
        { id: ids[last]!, seq: seqBase + items.length, sentAt: items[last]!.item.sentAt },
        { count: mediaCount, bytes: mediaBytes },
      );
      return { status: "done" };
    });
  } catch (error) {
    // THE KEYS ARE AWAY, NOT THE IMPORT BROKEN: thrown on, so pg-boss's retry
    // runs it again (the row is still `committing`) — a failed import can only
    // be discarded, and that would cost the admin the whole upload.
    if (error instanceof DmKeysUnavailableError) throw error;
    if (!(error instanceof ImportFailure)) reportError(error, { where: "messenger-import" });
    const reason =
      error instanceof ImportFailure ? error.message : "Importen fejlede. Prøv igen, eller skriv til os.";
    await notificationsRepo.withSystemData((ctx) =>
      messengerImportRepo.failImportForJob(ctx, importId, reason),
    );
    return { status: "failed" };
  }
}

/** A failure the admin can act on, said in their words; anything else is a bug. */
class ImportFailure extends Error {}

import type { DataContext } from "../../data/context.ts";
import { eventOrganizersRepo, eventsRepo } from "../../data/index.ts";
import type { EventViewerFacts } from "../../data/events.ts";
import { Problem } from "../../http/problems.ts";
import { t } from "../../lib/i18n.ts";
import eventMessages from "../../messages/events.ts";

/**
 * THE WRITE GATES FOR EDITING, CANCELLING AND APPOINTING EDITORS — OSO-1228.
 *
 * One function over `eventViewerFactsFor`, the query `can.edit`, `can.delete`
 * and `can.manageEditors` come from, rather than a second spelling of any of
 * them (D11). A 403, because the caller has already been shown the event.
 */
const REFUSAL = {
  canEdit: "cannotEdit",
  canDelete: "cannotDelete",
  canManageEditors: "cannotManageEditors",
} as const;

export async function requireCan(
  ctx: DataContext,
  id: number,
  fact: keyof typeof REFUSAL & keyof EventViewerFacts,
): Promise<void> {
  const facts = await eventsRepo.eventViewerFactsFor(ctx, [id]);
  if (!facts.get(id)?.[fact]) {
    throw new Problem("forbidden", { message: t(eventMessages)[REFUSAL[fact]] });
  }
}

/**
 * WHO MAY SAY WHICH GROUP ORGANIZES AN EVENT — OSO-1228. Decided before the
 * write, for a create (`current` null) and a patch alike; `next` undefined
 * means the request does not touch it.
 *
 *   · setting a group needs an active ADMIN of that group, and the group must
 *     be one of the event's (`groupIds`, as they will be after the write);
 *   · changing it AWAY from a group — to another, or back to the creator —
 *     needs an admin of the group it is leaving, so a creator who handed the
 *     event to a group cannot take it back (and with it the delete);
 *   · a `groupIds` that drops the organizing group is REFUSED, not cleared.
 *     Clearing would let any editor — the creator included — undo the
 *     group's organizership by unticking a group, which is the change the
 *     rule above keeps to the group's admins. An admin changes both in one
 *     request.
 *
 * Returns the value to write, or undefined for "leave it".
 */
export async function settleHost(
  ctx: DataContext,
  input: { current: number | null; next: number | null | undefined; groupIds: number[] },
): Promise<number | null | undefined> {
  const m = t(eventMessages);
  const refuse = (message: string): never => {
    throw new Problem("validationFailed", {
      fields: [{ path: "hostGroupId", code: "validationFailed", message }],
    });
  };
  const target = input.next === undefined ? input.current : input.next;
  if (target != null && !input.groupIds.includes(target)) {
    refuse(input.next === undefined ? m.hostGroupLeaving : m.signupGroupNotHost);
  }
  if (input.next === undefined || input.next === input.current) return undefined;

  const asked = [input.current, input.next].filter((id): id is number => id != null);
  const admin = await eventOrganizersRepo.adminGroupIds(ctx, asked);
  if (!asked.every((id) => admin.includes(id))) {
    throw new Problem("forbidden", { message: m.hostGroupNotAdmin });
  }
  return input.next;
}

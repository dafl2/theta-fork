import type calls from "../../i18n/messages/calls";
import type { Message } from "../../dm/types";

export type MessageCall = NonNullable<Message["call"]>;
export type CallsT = (typeof calls)["da"];

export interface CallItemLine {
  text: string;
  /** Drawn in the destructive colour: a call that was not picked up. */
  emphasis: boolean;
  action: "callBack" | "callAgain" | "join" | "return" | null;
}

/**
 * The line a call leaves in the thread (spec §8.1), the web's table row for row
 * (next-app/experiments/calls/callItemText.ts). `names` are the joined people of
 * a group call of two or more (empty while unknown); `starter` is the name of
 * the one who started it.
 */
export function callItemText(call: MessageCall, viewerId: number, t: CallsT, names: string[] = [], starter = ""): CallItemLine {
  const mine = call.createdBy !== null && Number(call.createdBy) === viewerId;
  const media = call.media;

  if (call.kind === "group") {
    if (call.state === "ended") return { text: t.groupEnded, emphasis: false, action: null };
    const action = call.joined ? "return" : "join";
    if (call.participantCount >= 2 && names.length > 0) return { text: t.inCallItem(names), emphasis: false, action };
    // Until the names are known, the line of who started it.
    if (mine && call.participantCount >= 1) return { text: t.youStarted, emphasis: false, action };
    return { text: t.someoneStarted(starter), emphasis: false, action };
  }

  const back = mine ? "callAgain" : "callBack";
  switch (call.endReason) {
    case "declined":
      return mine
        ? { text: t.unanswered(media), emphasis: true, action: back }
        : { text: t.youDeclined(media), emphasis: false, action: back };
    case "cancelled":
      return mine
        ? { text: t.outgoing(media), emphasis: false, action: back }
        : { text: t.missed(media), emphasis: true, action: back };
    case "missed":
    case "busy":
    case "unanswered":
    case "failed":
      return { text: mine ? t.unanswered(media) : t.missed(media), emphasis: true, action: back };
    default:
      return { text: mine ? t.outgoing(media) : t.incoming(media), emphasis: false, action: back };
  }
}

/** The inbox's line of a `call_missed` message: the caller's own unanswered call, or the callee's missed one. */
export function callPreview(mine: boolean, t: CallsT): string {
  return mine ? t.unansweredPreview : t.missedPreview;
}

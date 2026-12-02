"use client";

import type { ReactNode } from "react";
import type { Conversation } from "@/lib/api/messages";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/dms";
import bubble from "@/lib/i18n/messages/dmsBubble";
import { MissedCallPreview } from "@/experiments/calls/MissedCallPreview";
import { firstName, personName } from "./participants";

type LastMessage = NonNullable<Conversation["lastMessage"]>;
type Kind = NonNullable<LastMessage["attachmentKind"]>;

/** Feather's image, video, mic and paperclip — the line icons the app draws elsewhere. */
const ICONS: Record<Kind, ReactNode> = {
  image: (
    <>
      <rect x="3" y="3" width="18" height="18" rx="2" ry="2" />
      <circle cx="8.5" cy="8.5" r="1.5" />
      <polyline points="21 15 16 10 5 21" />
    </>
  ),
  video: (
    <>
      <polygon points="23 7 16 12 23 17 23 7" />
      <rect x="1" y="5" width="15" height="14" rx="2" ry="2" />
    </>
  ),
  audio: (
    <>
      <path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z" />
      <path d="M19 10v2a7 7 0 0 1-14 0v-2" />
      <line x1="12" y1="19" x2="12" y2="23" />
    </>
  ),
  file: (
    <path d="M21.44 11.05l-9.19 9.19a6 6 0 0 1-8.49-8.49l9.19-9.19a4 4 0 0 1 5.66 5.66l-9.2 9.19a2 2 0 0 1-2.83-2.83l8.49-8.48" />
  ),
};

/**
 * An inbox line's text: "Du: " when it is yours, in a group the sender's
 * first name (OSO-1059, as the app and the group push say it), then what was
 * said — or, for an attachment, its icon and the caption or the kind's name
 * (OSO-708), or the line for someone leaving or coming back. The header
 * dropdown and /beskeder both draw it.
 */
export function LastMessagePreview({ last, isGroup }: { last: LastMessage; isGroup: boolean }) {
  const t = useT(m);
  const tb = useT(bubble);
  const locale = useLocale();
  // Someone left or came back: the thread's own sentence, with nobody's "Du: "
  // or name in front of it — the name is in the sentence.
  if (last.actionCode) {
    const name = last.author ? personName(last.author, locale) : t.deletedPerson;
    if (last.actionCode === "user_left") return tb.systemLeft(name);
    if (last.actionCode === "user_rejoined") return tb.systemRejoined(name);
    // A missed call (OSO-1656): its own line with the experiment on, else the generic line below.
    if (last.actionCode === "call_missed") return <MissedCallPreview mine={last.isMine} fallback={tb.systemUpdated(name)} />;
    // A code this tab does not draw: the thread's generic line.
    return tb.systemUpdated(name);
  }
  const kind = last.attachmentKind;
  const text = kind ? (
    <>
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        aria-hidden
        className="inline-block align-[-2px] mr-1"
      >
        {ICONS[kind]}
      </svg>
      {last.excerpt || t.attachmentKind(kind)}
    </>
  ) : (
    last.excerpt
  );
  if (last.isMine) return t.mineExcerpt(text);
  // No author: a deleted account or a Messenger name nobody has claimed.
  if (isGroup && last.author) return <>{firstName(personName(last.author, locale))}: {text}</>;
  return text;
}

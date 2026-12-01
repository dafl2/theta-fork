"use client";

import { useState } from "react";
import type { Notification } from "@/lib/hooks/useNotifications";
import { AvatarStack } from "./AvatarStack";
import { AppLogo } from "./interop/AppLogo";
import { GroupInitial } from "./GroupInitial";
import { useImageArrival } from "./ui/Avatar";
import { Emoji } from "./ui/Emoji";
import { cn } from "./ui/cn";

/**
 * A notification row's picture: the people who did it, or, when no person is
 * named (a suspension, a rejected post: the moderator never is), the group's
 * own square as the group lists draw it, in the same 40px slot (OSO-1152).
 * A connected app's message shows the app's logo (contracts §4).
 */
export function NotificationFace({ n }: { n: Notification }) {
  if (n.app) return <AppLogo name={n.app.name} logoUrl={n.app.logoUrl} size="md" />;
  // The organisers' answer to an attendance request (invite-only events,
  // 2026-10-30) names nobody — never the editor who decided — so it shows
  // the event's calendar square, not a "?" face.
  if (!n.actor && n.otherActors.length === 0 && ORGANISERS_ANSWER.has(n.notificationType)) {
    return <EventSquare />;
  }
  if (!n.actor && n.otherActors.length === 0 && n.group) {
    return n.groupCoverImageUrl ? (
      <GroupCover url={n.groupCoverImageUrl} />
    ) : (
      <GroupInitial id={n.group.id} name={n.group.name} className="w-10 h-10 rounded-lg text-sm font-bold" />
    );
  }
  const faces = (
    <AvatarStack
      primaryUrl={n.actor?.avatar.small}
      primaryName={n.actor?.name || "?"}
      otherUrls={n.otherActors.map((a) => a.avatar.small)}
      otherNames={n.otherActors.map((a) => a.name ?? "")}
    />
  );
  const emojis = n.reactionEmojis?.slice(0, 3) ?? [];
  if (emojis.length === 0) return faces;
  return (
    <span className="relative flex shrink-0">
      {faces}
      <ReactionCluster emojis={emojis} />
    </span>
  );
}

/**
 * What was reacted with, at the faces' lower corner (OSO-1590): the newest
 * first and on top, overlapping as a post's reaction pills do
 * (`ReactionPillStack`). Each sits on a disc of the surface, so it reads over
 * a face; a group's own emoji is its picture. One whose picture does not load
 * is left out: its shortcode has no room in the disc.
 */
function ReactionCluster({ emojis }: { emojis: NonNullable<Notification["reactionEmojis"]> }) {
  // The addresses that failed, not the emojis: a fresh signed url is a new attempt.
  const [failed, setFailed] = useState<readonly string[]>([]);
  const shown = emojis.filter((e) => !e.url || !failed.includes(e.url));
  return (
    <span data-testid="notification-reactions" className="absolute -bottom-1.5 -right-1.5 z-20 flex items-center -space-x-1.5">
      {shown.map((e, i) => (
        <span
          key={e.emoji}
          className="relative inline-flex h-[18px] w-[18px] items-center justify-center rounded-full bg-surface text-foreground"
          style={{ zIndex: shown.length - i }}
        >
          <Emoji emoji={e.emoji} url={e.url} size="xs" noto onError={e.url ? () => setFailed((f) => [...f, e.url!]) : undefined} />
        </span>
      ))}
    </span>
  );
}

const ORGANISERS_ANSWER: ReadonlySet<string> = new Set([
  "event_attendance_approved",
  "event_attendance_declined",
]);

/** A calendar in the face's 40px slot. Decorative: the sentence beside it says what happened. */
function EventSquare() {
  return (
    <span
      aria-hidden="true"
      data-testid="notification-event-face"
      className="w-10 h-10 shrink-0 rounded-lg bg-primary-muted text-primary-muted-foreground flex items-center justify-center"
    >
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <rect x="3" y="4" width="18" height="18" rx="2" />
        <line x1="16" y1="2" x2="16" y2="6" />
        <line x1="8" y1="2" x2="8" y2="6" />
        <line x1="3" y1="10" x2="21" y2="10" />
      </svg>
    </span>
  );
}

/** The group's cover, fading in when it comes, as a face does (`Avatar`). */
function GroupCover({ url }: { url: string }) {
  const arrival = useImageArrival(url);
  return (
    // eslint-disable-next-line @next/next/no-img-element -- signed media URL, as `Avatar`
    <img {...arrival} src={url} alt="" className={cn("w-10 h-10 rounded-lg object-cover shrink-0", arrival.className)} />
  );
}

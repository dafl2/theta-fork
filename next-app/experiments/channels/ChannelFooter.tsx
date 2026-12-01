"use client";

import type { PostCard, UserSummary } from "@theta/api-client";
import { Avatar } from "@/components/ui/Avatar";
import { EmojiReactionPicker } from "@/components/EmojiReactionPicker";
import { TimeAgo } from "@/components/TimeAgo";
import { ReactionChips } from "@/components/ReactionChips";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";

type Counts = PostCard["reactions"]["counts"];

/** Up to three people who replied, newest-looking first, without repeats. */
export function repliersOf(comments: PostCard["comments"], limit = 3): UserSummary[] {
  const seen = new Set<number>();
  const people: UserSummary[] = [];
  for (const c of [...comments].reverse()) {
    if (!c.author || c.isAnonymous || seen.has(c.author.id)) continue;
    seen.add(c.author.id);
    people.push(c.author);
    if (people.length === limit) break;
  }
  return people;
}

/**
 * Slack's hover toolbar (OSO-872): on a device with a mouse, hovering or
 * focusing a message shows react and reply-in-thread at its top right. It is
 * absolutely placed against the row (PostCard's `group/row`, `relative`).
 * Focus inside the row keeps it up — the emoji picker takes focus when it
 * opens, so moving the mouse off the row does not take the picker with it.
 */
function HoverToolbar({
  groupId,
  onReact,
  canReact,
  onReply,
}: {
  groupId: number;
  onReact: (emoji: string, url?: string | null) => void;
  canReact: boolean;
  onReply?: () => void;
}) {
  const t = useT(m);
  if (!canReact && !onReply) return null;
  const BTN = "flex h-7 w-7 items-center justify-center rounded text-muted-foreground hover:bg-muted hover:text-foreground";
  return (
    <div
      role="toolbar"
      aria-label={t.messageActions}
      className="absolute right-12 -top-3 z-10 hidden items-center gap-0.5 rounded-md border border-border bg-surface p-0.5 shadow-sm pointer-fine:group-hover/row:flex pointer-fine:group-focus-within/row:flex"
    >
      {canReact && (
        <EmojiReactionPicker groupId={groupId} onSelect={onReact} startExpanded closeOnEscape>
          <button type="button" aria-label={t.addReaction} title={t.addReaction} className={BTN}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
              <path d="M22 11v1a10 10 0 1 1-9-10" />
              <path d="M8 14s1.5 2 4 2 4-2 4-2" />
              <line x1="9" y1="9" x2="9.01" y2="9" />
              <line x1="15" y1="9" x2="15.01" y2="9" />
              <path d="M16 5h6" />
              <path d="M19 2v6" />
            </svg>
          </button>
        </EmojiReactionPicker>
      )}
      {onReply && (
        <button type="button" onClick={onReply} aria-label={t.replyInThread} title={t.replyInThread} className={BTN}>
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" />
          </svg>
        </button>
      )}
    </div>
  );
}

/**
 * A channel message's footer, after Slack's: one chip per reaction with its
 * count (`ReactionChips`, yours outlined, a tap joins or leaves), an
 * add-reaction chip, and under them the replies — faces, "N svar", when the last came.
 * Without `onOpenThread` (the thread's own parent, its replies right below)
 * there is no replies line.
 */
export function ChannelFooter({
  postId,
  groupId,
  counts,
  onReact,
  canReact,
  canComment,
  onBlocked,
  replyCount,
  repliers,
  lastReplyAt,
  onOpenThread,
}: {
  postId: number;
  groupId: number;
  counts: Counts;
  onReact: (emoji: string, url?: string | null) => void;
  canReact: boolean;
  canComment: boolean;
  onBlocked: () => void;
  replyCount: number;
  repliers: UserSummary[];
  lastReplyAt: string;
  onOpenThread?: () => void;
}) {
  const t = useT(m);

  const replyButton = (
    <button
      type="button"
      onClick={replyCount > 0 || canComment ? onOpenThread : onBlocked}
      className="text-xs font-semibold text-primary hover:underline"
    >
      {replyCount > 0 ? t.replies(replyCount) : t.reply}
    </button>
  );

  // No reactions yet: on a desktop the hover toolbar offers the add, so the
  // chip line (a lone "☺+", or "☺+ Svar") is kept for touch screens only
  // (OSO-872). Not for a reader who may not react (a non-member): the toolbar
  // has nothing for them, and the chip line's add is their "join to react".
  // `bare` — nothing at all under the post — also drops the padding.
  const noChips = onOpenThread !== undefined && canReact && counts.every((c) => c.count === 0);
  const bare = noChips && replyCount === 0;

  return (
    <div className={`mx-gutter space-y-1.5 ${bare ? "pb-3 pointer-fine:pb-1" : "pb-3"}`}>
      {/* Stream rows only: the thread panel's parent keeps its chips in view. */}
      {onOpenThread && (
        <HoverToolbar
          groupId={groupId}
          onReact={onReact}
          canReact={canReact}
          onReply={replyCount > 0 || canComment ? onOpenThread : undefined}
        />
      )}
      <div className={`flex flex-wrap items-center gap-1${noChips ? " pointer-fine:hidden" : ""}`}>
        <ReactionChips source={{ kind: "post", id: postId }} groupId={groupId} counts={counts} onReact={onReact} canReact={canReact} onBlocked={onBlocked} addChip />
        {/* No thread yet: "Svar" rides along here rather than taking a line. */}
        {onOpenThread && replyCount === 0 && <span className="ml-1">{replyButton}</span>}
      </div>

      {onOpenThread && replyCount > 0 && (
        <div className="flex items-center gap-2 text-xs">
          {repliers.length > 0 && (
            <span aria-hidden="true" className="flex -space-x-1">
              {repliers.map((u) => (
                <span key={u.id} className="rounded-full ring-2 ring-surface">
                  <Avatar url={u.avatar.small} name={u.name ?? ""} size="xs" />
                </span>
              ))}
            </span>
          )}
          {replyButton}
          <span className="flex items-center gap-1 text-subtle-foreground">
            {t.lastReply} <TimeAgo date={lastReplyAt} />
          </span>
        </div>
      )}
    </div>
  );
}

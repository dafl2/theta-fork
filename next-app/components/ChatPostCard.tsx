"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import type { PostCard as V1PostCard } from "@theta/api-client";
import { ActionMenu, ActionMenuItem } from "./ui/ActionMenu";
import { Avatar } from "./ui/Avatar";
import { EmojiReactionPicker, type EmojiPickerHandle } from "./EmojiReactionPicker";
import { EventFeedCard } from "./EventFeedCard";
import { GroupTab } from "./GroupTab";
import { Notice } from "./Notice";
import { postSharePath, SmilePlusIcon } from "./PostActionRow";
import { ReactionChips } from "./ReactionChips";
import { TimeAgo } from "./TimeAgo";
import { scrollIntoBounds } from "@/lib/anchoredPosition";
import { readyAttachments } from "@/lib/attachments";
import { useCopyToClipboard } from "@/lib/hooks/useCopyToClipboard";
import { useDoubleTap } from "@/lib/hooks/useDoubleTap";
import { useLongPress } from "@/lib/hooks/useLongPress";
import { usePostReaction } from "@/lib/hooks/usePostReaction";
import { markRead } from "@/lib/hooks/usePostReads";
import { opensElsewhere } from "@/lib/opensElsewhere";
import { plainTextOf } from "@/lib/plainText";
import { showPostTitle } from "@/lib/postTitle";
import { useT } from "@/lib/i18n/client";
import cComments from "@/lib/i18n/messages/cComments";
import cComposer from "@/lib/i18n/messages/cComposer";
import cEvents from "@/lib/i18n/messages/cEvents";
import cPolls from "@/lib/i18n/messages/cPolls";
import m from "@/lib/i18n/messages/cPost";
import cShare from "@/lib/i18n/messages/cShare";
import { useNamedReactionCheck } from "./OwnAnonymousPost";
import { isOwnAnonymousPost } from "@/lib/ownAnonymousPost";

const FOOTER_BUTTON =
  "inline-flex h-8 items-center gap-1.5 rounded-lg px-2 text-sm font-medium text-muted-foreground hover:bg-muted hover:text-foreground transition-colors";

/**
 * A POST IN A CHAT (OSO-1612): the card a group's chat gets for each new post
 * or event, and what a post or event link pasted in any chat becomes. A window
 * onto the post, never a copy: the words, the reactions, the comment count and
 * the answer to an event are the post's, and so is everything its controls
 * write. The message it rides in has nothing of its own.
 *
 * Made of the feed card's pieces (`ReactionChips` + `usePostReaction`, the
 * reaction picker, `EventFeedCard`), and narrow enough for the corner chat.
 * The whole card opens the post; "Kommenter" opens it with the comment field
 * focused (`?fokus=1`). Its menu has Reagér, Kommenter and Kopiér link only:
 * deleting, reporting and the rest act on the post, from the post.
 *
 * An event's card is the feed's own (`EventFeedCard`): the event page has its
 * discussion, so it has no reactions or comments, and its menu only Kopiér link.
 */
export function ChatPostCard({
  post,
  showGroup = false,
  sharedBy = null,
}: {
  post: V1PostCard;
  showGroup?: boolean;
  /** Who put the post in the chat by hand (OSO-1634): the heading says so, as the post may be old. */
  sharedBy?: string | null;
}) {
  if (post.event) return <EventWindow post={post} event={post.event} showGroup={showGroup} />;
  return <PostWindow post={post} showGroup={showGroup} sharedBy={sharedBy} />;
}

/**
 * The card's ⋮. The newest card sits at the thread's fold, where the panel
 * would open out of sight: the thread scrolls it into view, as for a
 * message's menu.
 */
function CardMenu({ label, sharePath, children }: { label: string; sharePath: string; children?: React.ReactNode }) {
  const t = useT(m);
  const tShare = useT(cShare);
  const { status, copy } = useCopyToClipboard();
  const box = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (open) scrollIntoBounds(box.current?.querySelector('[role="menu"]'));
  }, [open]);
  return (
    <div ref={box} className="ml-auto shrink-0">
      <ActionMenu label={label} size="sm" open={open} onOpenChange={setOpen}>
        {children}
        <ActionMenuItem onSelect={() => void copy(`${window.location.origin}${sharePath}`)} keepOpen>
          <span aria-live="polite">
            {status === "copied" ? tShare.linkCopied : status === "failed" ? tShare.copyFailed : t.copyLink}
          </span>
        </ActionMenuItem>
      </ActionMenu>
    </div>
  );
}

/**
 * An event's card. Opening the event from it marks the card's POST seen: that
 * is what moves the chat's read marker past the card (`POST /posts/read`),
 * and the event page marks no post.
 */
function EventWindow({ post, event, showGroup }: { post: V1PostCard; event: NonNullable<V1PostCard["event"]>; showGroup: boolean }) {
  const te = useT(cEvents);
  const queryClient = useQueryClient();
  const eventPath = `/begivenheder/${event.id}`;
  return (
    <div
      onClickCapture={(e) => {
        if ((e.target as Element).closest?.(`a[href="${eventPath}"]`)) markRead(post.id, post.createdAt, true, queryClient);
      }}
    >
      <EventFeedCard
        post={post}
        event={event}
        showGroup={showGroup}
        compact
        preheader={showGroup ? undefined : te.newEventInGroup}
        menu={<CardMenu label={te.eventActions} sharePath={eventPath} />}
      />
    </div>
  );
}

function PostWindow({ post, showGroup, sharedBy }: { post: V1PostCard; showGroup: boolean; sharedBy: string | null }) {
  const t = useT(m);
  const tComments = useT(cComments);
  const tComposer = useT(cComposer);
  const tPolls = useT(cPolls);
  const poll = post.polls[0];
  const router = useRouter();
  const { counts, mine, handleReact: reactNow, notice } = usePostReaction(post.id, post.reactions);
  // OSO-1663: the anonymous author is asked before a reaction names them, here as on the post.
  const namedReaction = useNamedReactionCheck(post.id, isOwnAnonymousPost(post), counts, reactNow);
  const handleReact = namedReaction.react;

  const postUrl = post.permalink || `/grupper/${post.group.slug}/opslag/${post.id}`;
  const commentUrl = `${postUrl}?fokus=1`;
  // An anonymous post names nobody, whoever is looking.
  const name = post.isAnonymous ? t.anonymous : (post.author?.name ?? t.anonymous);
  const words = post.excerpt.trim() || plainTextOf(post.bodyHtml);
  const picture = readyAttachments(post.attachments).find((a) => a.kind === "image");
  const canReact = post.can.react;

  // A finger's double tap or hold opens the reaction bar for the post, as on a
  // message; a single tap opens the post once the double tap's window is past.
  const picker = useRef<EmojiPickerHandle>(null);
  const openPicker = () => picker.current?.open();
  const doubleTap = useDoubleTap(canReact, openPicker);
  const hold = useLongPress(canReact, openPicker);
  const open = doubleTap.later(() => router.push(postUrl));

  return (
    <article aria-label={t.postBy(name)} className="w-full min-w-0 rounded-card border border-border bg-surface">
      {showGroup && <GroupTab group={post.group} />}
      <Link
        href={postUrl}
        onPointerDown={(e) => {
          doubleTap.bind.onPointerDown(e);
          hold.onPointerDown(e);
        }}
        onPointerMove={hold.onPointerMove}
        onPointerUp={hold.onPointerUp}
        onPointerCancel={hold.onPointerCancel}
        onContextMenu={hold.onContextMenu}
        onClickCapture={hold.onClickCapture}
        onClick={(e) => {
          if (opensElsewhere(e)) return;
          e.preventDefault();
          open();
        }}
        className="block rounded-t-card px-3 pt-3 pb-2 touch-manipulation pointer-coarse:select-none [-webkit-touch-callout:none] hover:bg-surface-2 transition-colors"
      >
        {/* In a thread the card says what it is; under a pasted link the group's tab does. */}
        {!showGroup && <span className="mb-1.5 block text-xs text-subtle-foreground">{sharedBy ? t.sharedPostBy(sharedBy) : t.newPostInGroup}</span>}
        <span className="flex min-w-0 items-center gap-2">
          {!post.isAnonymous && <Avatar url={post.author?.avatar.small ?? null} name={name} size="sm" />}
          <span className="min-w-0 truncate text-sm font-semibold text-foreground">{name}</span>
          <span className="shrink-0 text-xs text-subtle-foreground">
            <TimeAgo date={post.createdAt} />
          </span>
        </span>
        {showPostTitle(post) && <span className="mt-1.5 block text-sm font-semibold text-foreground">{post.title}</span>}
        {words && <span className="mt-1.5 block line-clamp-3 text-sm leading-snug text-foreground wrap-anywhere">{words}</span>}
        {/* The card does not hold the poll, it says there is one: voting is on the post, a tap away. */}
        {poll && (
          <span className="mt-2 flex items-center gap-1.5 text-sm text-muted-foreground">
            <svg aria-hidden viewBox="0 0 24 24" className="size-4 shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M6 20V10M12 20V4M18 20v-7" />
            </svg>
            <span className="font-medium text-foreground">{tComposer.poll}</span>
            {poll.voterCount != null && <span>· {tPolls.votes(poll.voterCount)}</span>}
          </span>
        )}
        {picture && (
          <img
            src={picture.renditions?.grid ?? picture.url}
            alt={picture.altText ?? ""}
            className="mt-2 max-h-64 w-full rounded-lg object-cover"
          />
        )}
      </Link>

      <ReactionChips
        className="flex flex-wrap items-center gap-1 px-3 pb-2"
        rows={1}
        source={{ kind: "post", id: post.id }}
        groupId={post.group.id}
        counts={counts}
        onReact={handleReact}
        canReact={canReact}
      />
      <Notice notice={notice} />
      {namedReaction.dialog}

      <div className="flex items-center gap-1 border-t border-border px-1.5 py-1">
        {canReact && (
          <EmojiReactionPicker handleRef={picker} groupId={post.group.id} selected={mine} onSelect={handleReact}>
            <button type="button" aria-label={t.react} title={t.react} className={FOOTER_BUTTON}>
              <SmilePlusIcon size={16} />
            </button>
          </EmojiReactionPicker>
        )}
        <Link href={commentUrl} className={FOOTER_BUTTON}>
          {t.comment}
          {post.topLevelCommentCount > 0 && ` · ${post.topLevelCommentCount}`}
          {/* New comments: a dot for the eye, the words for a screen reader. */}
          {post.unreadCommentCount > 0 && (
            <>
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-primary" />
              <span className="sr-only"> {tComments.newCommentsArrived(post.unreadCommentCount)}</span>
            </>
          )}
        </Link>
        <CardMenu label={t.postActions(name)} sharePath={postSharePath(post)}>
          {canReact && (
            // Once the menu has gone: the bar is a popover of its own.
            <ActionMenuItem onSelect={() => setTimeout(openPicker, 0)}>{t.react}</ActionMenuItem>
          )}
          <ActionMenuItem onSelect={() => router.push(commentUrl)}>{t.comment}</ActionMenuItem>
        </CardMenu>
      </div>
    </article>
  );
}

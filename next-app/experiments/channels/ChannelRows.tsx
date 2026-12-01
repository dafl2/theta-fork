"use client";

import { Fragment } from "react";
import type { PostCard as Post } from "@theta/api-client";
import { PostCard } from "@/components/PostCard";
import { DAY_PILL, dayLabel, sameDay } from "@/experiments/channels/dayLabel";
import { isFollowOn } from "@/experiments/channels/followOn";
import { NewSinceDivider } from "@/experiments/channels/useNewSince";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";

/**
 * A channel's rows, OLDEST FIRST in the DOM — the order they are read in, so
 * Tab, Shift+Tab from the composer and a screen reader all go the way the eye
 * does. `posts` comes newest first (`channelOrder`); the caller wraps the
 * rows in ONE block inside its `column-reverse` scroll box, which keeps the
 * bottom anchoring (older pages load above without the view jumping).
 */
export function ChannelRows({
  posts,
  newSinceId,
  threadId = null,
  allowAnonymousComments,
  onOpenThread,
}: {
  posts: Post[];
  newSinceId: number | null;
  /** The post whose thread panel is open — kept tinted, as Slack does, so the reader sees which post the panel belongs to. */
  threadId?: number | null;
  allowAnonymousComments: boolean;
  onOpenThread: (postId: number) => void;
}) {
  const t = useT(m);
  const locale = useLocale();
  return posts
    .map((post, i) => {
      // A divider above the first post of each day. The oldest loaded post
      // always gets one; an older page of the same day moves it up.
      const older = posts[i + 1];
      const label = !older || !sameDay(post.createdAt, older.createdAt) ? dayLabel(post.createdAt, locale, t) : null;
      const isNew = post.id === newSinceId;
      const followOn = isFollowOn(post, older, label !== null || isNew);
      return (
        <Fragment key={post.id}>
          {/* The first new post starting a day gets one divider, the Nye line carrying the date — as Slack draws it. */}
          {label && !isNew && (
            <div role="separator" aria-label={label} className="relative flex justify-center py-2">
              <div aria-hidden="true" className="absolute inset-x-0 top-1/2 border-t border-border" />
              <span className={DAY_PILL}>{label}</span>
            </div>
          )}
          {isNew && <NewSinceDivider day={label} />}
          <div aria-current={post.id === threadId ? "true" : undefined} className={post.id === threadId ? "bg-primary-muted" : undefined}>
            <PostCard
              post={post}
              variant="channel"
              followOn={followOn}
              allowAnonymousComments={allowAnonymousComments}
              onOpenThread={() => onOpenThread(post.id)}
            />
          </div>
        </Fragment>
      );
    })
    .reverse();
}

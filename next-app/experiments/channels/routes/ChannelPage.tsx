"use client";

import { use, useEffect } from "react";
import Link from "next/link";
import { isThetaError } from "@theta/api-client";
import { PostCard } from "@/components/PostCard";
import { PostComposer } from "@/components/PostComposer";
import { InlineComposer } from "../InlineComposer";
import { ChannelHeader } from "@/experiments/channels/ChannelHeader";
import { ChannelIntro } from "@/experiments/channels/ChannelIntro";
import { ChannelLoadError } from "@/experiments/channels/ChannelLoadError";
import { ChannelRows } from "@/experiments/channels/ChannelRows";
import { ChannelFrameLoading } from "@/experiments/channels/ChannelLoading";
import { Loader } from "@/components/ui/Loading";
import { ThreadPanel } from "@/experiments/channels/ThreadPanel";
import { CODE_BLOCKS } from "@/experiments/channels/codeBlocks";
import { channelOrder } from "@/experiments/channels/channelOrder";
import { useKeptPlace } from "@/experiments/channels/useKeptPlace";
import { useLiveHead } from "@/experiments/channels/useLiveHead";
import { NewPostsPill, useNewPosts } from "@/experiments/channels/useNewPosts";
import { useNewSince } from "@/experiments/channels/useNewSince";
import { useThreadParam } from "@/experiments/channels/useThreadParam";
import { useVisitStamp } from "@/experiments/channels/useVisitStamp";
import { rememberChannel } from "@/experiments/channels/mode";
import { useFeedItem } from "@/lib/hooks/useFeedItem";
import { useMe } from "@/lib/hooks/useConversations";
import { useV1Group, useV1GroupPosts } from "@/lib/hooks/useGroupPage";
import { useInfiniteScrollRef } from "@/lib/hooks/useInfiniteScrollRef";
import { useTitle } from "@/lib/hooks/useTitle";
import { useT } from "@/lib/i18n/client";
import m from "@/experiments/channels/messages";
import mg from "@/lib/i18n/messages/groups";

/** How many pages back (20 posts each) a channel reads to find its "Nye" line. */
const NEW_SINCE_PAGES = 5;

export default function ChannelPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = use(params);
  // Keyed so the thread panel and the visit stamp start over per channel.
  return <Channel key={slug} slug={slug} />;
}

/**
 * One group as a channel (OSO-855): its posts oldest-to-newest with the
 * newest at the bottom, the composer under them, and a post's comments in a
 * panel beside them. The same feed query as the group page — the same
 * `newest` order and the same 1 Hz poll — read from the other end; the poll
 * stays on once older pages load (`useLiveHead`).
 *
 * `flex-col-reverse` DOES THE CHAT PART: the scroll box's one block of rows
 * sits at its bottom and the scroll offset counts from there, so the box
 * starts at the bottom, older pages load at the top without the view
 * jumping, and a new post appears at the bottom. The rows themselves are
 * oldest first (`ChannelRows`), the order they are read in.
 */
function Channel({ slug }: { slug: string }) {
  const t = useT(m);
  const tg = useT(mg);
  const { data: group, error, refetch } = useV1Group(slug);
  useTitle(group?.name);
  const readable = group?.can.readContent === true;
  const {
    data,
    hasNextPage,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
    isLoading,
    isError: postsFailed,
    isFetchedAfterMount,
    refetch: refetchPosts,
  } = useV1GroupPosts(
    slug,
    "newest",
    { enabled: readable },
  );
  // Only a failed FIRST read: a failed refetch keeps `data`, and the loaded
  // channel stays as it was.
  const firstReadFailed = postsFailed && !data;
  const olderRef = useInfiniteScrollRef(hasNextPage, isFetchingNextPage, fetchNextPage);
  useLiveHead(readable ? slug : "", data?.pages.length ?? 0);
  const { threadId, openThread, closeThread } = useThreadParam();
  const posts = channelOrder(data?.pages);
  const { data: me } = useMe();
  const { box, setBox, count: newCount, jumpToNewest } = useNewPosts(posts, me?.id ?? null);
  useKeptPlace(slug, box, posts.length > 0);
  const newSince = useNewSince(slug, posts, me?.id ?? null, isFetchedAfterMount, !hasNextPage);
  const pageCount = data?.pages.length ?? 0;
  // The line is on an older page: read back to it, so the channel can open
  // there — but not endlessly after a long time away, nor again after a
  // failed read (scrolling up retries that one).
  const readBack = newSince.older && !isFetchNextPageError && pageCount < NEW_SINCE_PAGES;
  useEffect(() => {
    if (readBack && !isFetchingNextPage) void fetchNextPage();
  }, [readBack, isFetchingNextPage, fetchNextPage]);
  const loadedThread = posts.find((p) => p.id === threadId);
  // A linked thread may be older than the loaded pages: read that one post.
  const { data: linkedThread } = useFeedItem(threadId !== null && !loadedThread ? threadId : 0);

  useEffect(() => rememberChannel(slug), [slug]);

  // An admin of a group above has no membership here to stamp (OSO-1528).
  useVisitStamp(slug, group?.viewerMembership?.status === "active" && !group.viewerMembership.isInherited);

  if (!group) {
    if (!error) return <ChannelFrameLoading />;
    return isThetaError(error, "notFound") ? (
      <ChannelLoadError message={tg.groupNotFound} backLink />
    ) : (
      <ChannelLoadError
        message={tg.groupLoadFailed}
        hint={tg.checkConnection}
        onRetry={() => void refetch()}
        backLink
      />
    );
  }

  // A post id from another group's URL opens nothing here.
  const threadPost =
    loadedThread ?? (linkedThread?.group.slug === slug ? { ...linkedThread, comments: [] } : null);

  return (
    <div className="flex h-[calc(100dvh-3.5rem-1px)] bg-surface">
      <section className={`flex-1 min-w-0 flex-col ${threadPost ? "hidden lg:flex" : "flex"}`}>
        <ChannelHeader group={group} />

        {!readable ? (
          <div className="flex-1 p-8 text-center text-sm text-muted-foreground">
            <p>{t.noAccess}</p>
            <Link href={`/grupper/${slug}`} className="text-primary underline">
              {t.goToGroup}
            </Link>
          </div>
        ) : (
          <div className="relative flex-1 min-h-0 flex flex-col">
            {/* `data-popover-bounds`: this box clips, so the reaction picker must
                place itself inside it rather than against the window (OSO-560). */}
            <div
              ref={setBox}
              data-popover-bounds=""
              className={`flex-1 min-h-0 overflow-y-auto flex flex-col-reverse py-2 ${CODE_BLOCKS}`}
            >
              {/* ONE block, read top to bottom: the reversed box only anchors
                  it to the bottom, so the DOM runs oldest to newest. */}
              <div className="shrink-0 flex flex-col">
                {/* The channel's first row: once the oldest post is in, and
                    alone in a channel nobody has posted in. */}
                {!isLoading && !hasNextPage && !firstReadFailed && <ChannelIntro group={group} />}
                {/* A failed first read is not an empty channel. */}
                {!isLoading && firstReadFailed && (
                  <ChannelLoadError message={t.postsLoadFailed} onRetry={() => void refetchPosts()} />
                )}
                {/* Never the browser's scroll anchor: at the top, the sentinel
                    is the first node in view, and the loading line appearing
                    under it made the rows jump down by its height. */}
                <div ref={olderRef} className="h-4 shrink-0 [overflow-anchor:none]" />
                {isFetchingNextPage && <Loader fill={false} label={t.loadingOlder} className="py-4 [overflow-anchor:none]" />}
                {/* Also while "Prøv igen" runs: a refetch with no data is a
                    first read again (react-query sets it back to pending). */}
                {isLoading && <Loader />}
                <ChannelRows
                  posts={posts}
                  newSinceId={newSince.id}
                  threadId={threadId}
                  allowAnonymousComments={group.allowAnonymousPosts}
                  onOpenThread={openThread}
                />
              </div>
            </div>
            <NewPostsPill count={newCount} onClick={jumpToNewest} />
          </div>
        )}

        {group.can.createPost && (
          <div className="shrink-0 border-t border-border bg-muted p-3">
            {/* The one-line box IS the full composer's trigger (OSO-869): "+"
                opens the dialog with its text, so there is still one composer. */}
            <PostComposer
              groupId={group.id}
              groupSlug={slug}
              allowAnonymous={group.allowAnonymousPosts}
              renderTrigger={({ openWith, draftLine }) => (
                <InlineComposer
                  groupId={group.id}
                  groupSlug={slug}
                  groupName={group.name}
                  openWith={openWith}
                  draftLine={draftLine}
                />
              )}
            />
          </div>
        )}
      </section>

      {threadPost && (
        <ThreadPanel threadId={threadPost.id} channelName={group.name} onClose={closeThread}>
          {/* The post's own page, in the panel: the whole thread, live,
              with its reply form — headed by the post as a channel row. */}
          <PostCard
            key={threadPost.id}
            post={threadPost}
            variant="detail"
            threadParent
            allowAnonymousComments={group.allowAnonymousPosts}
          />
        </ThreadPanel>
      )}
    </div>
  );
}

"use client";

import { use, useRef, useEffect, useState } from "react";
import type { Page, PostCard as PostCardDoc } from "@theta/api-client";
import { useTitle } from "@/lib/hooks/useTitle";
import { DEFAULT_GROUP_FEED_SORT } from "@/lib/groupFeedSort";
import { FeedSortMenu } from "@/components/FeedSortMenu";
import {
  useV1Group,
  useV1GroupPosts,
  type GroupFeedSort,
} from "@/lib/hooks/useGroupPage";
import { GroupInfoSidebar } from "@/components/GroupInfoSidebar";
import { GroupWelcomeCard } from "@/components/GroupWelcomeCard";
import { InvitePeopleCard } from "@/components/InvitePeopleCard";
import { PostCard } from "@/components/PostCard";
import { LoadGate, Loader, useLoadGate } from "@/components/ui/Loading";
import { PostComposer } from "@/components/PostComposer";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groups";
import { Card } from "@/components/ui/Card";
import { ASIDE_COLUMN } from "@/components/pageColumns";

/**
 * THE FIRST SCREEN ON /api/v1 — spec §4.2
 *
 * Everything this component reads comes from `@theta/api-client`, which is
 * generated from `backend/openapi.json`, which is generated from the Zod
 * schemas. There is no hand-written fetch here and no shape declared here: a
 * field renamed in `backend/src/schemas/groups.ts` fails THIS FILE's typecheck
 * once the document and the client are regenerated. That closed loop is the
 * point of the slice; the screen is how it is proven on something a person
 * actually uses.
 *
 * WHAT WENT AWAY
 *
 *  - `useGroupBySlug`. A group is addressed by slug OR id in one path segment
 *    (D8), so the by-slug -> id -> feed waterfall is one request.
 *  - The privacy arithmetic. `group.privacy_level === "private_group" &&
 *    !isMember` was the access rule, restated in a language that cannot
 *    enforce it and next to a server that answers 404 either way.
 *    `can.readContent` is the same predicate, computed by the same function
 *    the route guard applies (D11).
 *  - `isMember` / `isPending`, for the same reason: the composer is drawn on
 *    `can.createPost`, which is the boolean `POST /groups/{ref}/posts` checks.
 *  - The 1 Hz refetch of the whole first page. It still polls at 1 Hz — the
 *    server says so in `meta.pollAfterMs` — but a tick with nothing new is
 *    `{data: null, unchanged: true}` (§1.10) rather than twenty serialized
 *    posts.
 *
 * NOTHING IS BRIDGED ANY MORE. `GroupInfoSidebar` was the last component on
 * `lib/types.ts` here and it reads `Group` from `@theta/api-client` now, so
 * `toLegacyGroup` — and with it the last mapping in `lib/api/v1-compat.ts` —
 * has no caller left.
 *
 * The unread badge clears again, and it clears by an ACT: `PATCH
 * …/membership {hasVisited: true}` in the group LAYOUT, because §1.6 gives
 * this surface no GET with a side effect and the stamp the old by-slug read
 * did on the way past had to become one.
 */
export default function GroupFeedClient({
  params,
  initialPosts,
}: {
  params: Promise<{ slug: string }>;
  /**
   * The first page as `page.tsx` read it on the server (OSO-687), or `null`
   * when that read did not resolve — or when the viewer may not read the
   * group's content at all, which the page checks for the same reason the hook
   * does. It is what puts the cards in the HTML; a `null` leaves this component
   * fetching exactly as it always did.
   */
  initialPosts?: Page<PostCardDoc> | null;
}) {
  const t = useT(m);
  const { slug } = use(params);
  const { data: group } = useV1Group(slug);
  useTitle(group?.name);
  const [sort, setSort] = useState<GroupFeedSort>(DEFAULT_GROUP_FEED_SORT);
  // Whether the reader has ever changed the sort. Once they have, the server's
  // seed is spent for the life of the page — see the `seed` note below.
  const [sortTouched, setSortTouched] = useState(false);

  const {
    data,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isLoading,
  } = useV1GroupPosts(slug, sort, {
    // The server answers 404 for a group whose content this viewer may not
    // read. Asking anyway would be one guaranteed-failed request per visit to
    // every private group somebody is not in.
    enabled: group?.can.readContent === true,
    /**
     * THE SEED ONLY APPLIES TO THE SORT IT WAS READ WITH, AND ONLY UNTIL THE
     * READER TOUCHES THE CONTROL.
     *
     * The sort half is the obvious one: the server read the default, so the
     * moment the reader picks another the key changes and the seeded page
     * belongs to a different list. Handing it over anyway would put the wrong
     * posts under the right cache key — silently, and only for whoever touched
     * the control.
     *
     * The LATCH is the half that is easy to miss, because comparing the sort
     * alone looks sufficient. `initialData` is consulted when react-query
     * CREATES a cache entry, not only on first mount — so: switch to
     * "recent_comments", stay there past `gcTime` (5 minutes, and the inactive
     * "newest" entry is collected), switch back, and the entry is built afresh
     * with a server seed that is now minutes old. `staleTime: 0` refetches at
     * once, so it is a one-round-trip flash of a stale list rather than lasting
     * wrong state, but it is the same class the sort comparison was written
     * against and the comparison cannot see it.
     *
     * So the seed is spent: one switch retires it for the life of the page. A
     * `useState` rather than a ref because retiring it must re-render — the
     * value is read during render, and a ref mutation would leave this call
     * still handing over the seed until something else happened to render.
     */
    seed: !sortTouched && sort === DEFAULT_GROUP_FEED_SORT ? initialPosts : null,
  });

  const observerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = observerRef.current;
    if (!el || !hasNextPage) return;

    const observer = new IntersectionObserver(
      ([entry]) => {
        if (entry.isIntersecting && hasNextPage && !isFetchingNextPage) {
          fetchNextPage();
        }
      },
      { threshold: 0.1 }
    );

    observer.observe(el);
    return () => observer.disconnect();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);

  // The cards and the sidebar are handed the v1 documents as they arrived,
  // which is also why a poll that answered `unchanged` re-renders nothing: the
  // page objects are identical by reference.
  const posts = data?.pages.flatMap((page) => page.items) ?? [];
  // The whole tab, composer and sort included, comes with its first posts.
  const firstLoad = useLoadGate(!isLoading, { once: true });

  if (!group) {
    return null;
  }

  if (!group.can.readContent) {
    const isPending = group.viewerMembership?.status === "pending";
    return (
      <div className="flex gap-4">
        <div className="flex-1 min-w-0">
          <Card className="p-8 text-center">
            <svg width="48" height="48" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" className="mx-auto text-subtle-foreground mb-4">
              <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
              <path d="M7 11V7a5 5 0 0 1 10 0v4" />
            </svg>
            <h2 className="text-lg font-semibold text-foreground mb-1">{t.privateGroup}</h2>
            <p className="text-sm text-muted-foreground">
              {isPending
                ? t.requestPending
                : t.requestToSee}
            </p>
          </Card>
        </div>
        <div className={ASIDE_COLUMN}>
          <div className="sticky top-[4.5625rem]">
            <GroupInfoSidebar group={group} />
          </div>
        </div>
      </div>
    );
  }

  if (!firstLoad.show) return <Loader />;

  return (
    <div className={`flex gap-4${firstLoad.fade ? " animate-arrive" : ""}`}>
      <div className="flex-1 min-w-0 space-y-4">
        {/* Admins of a group still under five (OSO-1555): "Inviter folk", to the share view. */}
        <InvitePeopleCard group={group} />
        {/* The order sits between the write box and the posts with the same
            4px above it as below (Thea, 2026-11-05). Gaps only, never a
            negative margin: its box must not reach into a card. */}
        <div className="space-y-1">
          {group.can.createPost && (
            <PostComposer
              groupId={group.id}
              groupSlug={slug}
              allowAnonymous={group.allowAnonymousPosts}
            />
          )}
          <div className="flex justify-end">
            <FeedSortMenu
              boxOnPhone={false}
              sort={sort}
              onChange={(next) => {
                setSortTouched(true);
                setSort(next);
              }}
            />
          </div>

          {/* Another sort: only the posts wait for it. */}
          <LoadGate ready={!isLoading} className="space-y-4">
            {() => (
              <>
                {posts.map((post) => (
                  <PostCard
                    key={post.id}
                    post={post}
                    allowAnonymousComments={group.allowAnonymousPosts}
                    showPinned
                  />
                ))}

                {/* THE GROUP'S FIRST POST. Drawn once the last page is in, so it sits
                    below the oldest real post in whichever order the feed is sorted —
                    and is the only thing in the feed of a group nobody has posted in. */}
                {!hasNextPage && <GroupWelcomeCard group={group} />}
              </>
            )}
          </LoadGate>
        </div>

        {hasNextPage && <div ref={observerRef} className="h-10" />}

        {isFetchingNextPage && <Loader fill={false} label={t.loadingMorePosts} className="py-4" />}
      </div>

      <div className={ASIDE_COLUMN}>
        <div className="sticky top-[4.5625rem] space-y-4">
          <GroupInfoSidebar group={group} />
        </div>
      </div>
    </div>
  );
}

import type { Page, PostCard } from "@theta/api-client";

/**
 * A channel's posts, newest first, as the feed pages them (`ChannelRows`
 * lays them out oldest first). The group feed serves PINNED posts first,
 * which reversed would park a months-old pin under today's messages; sorted
 * by creation, it sits where it was written once the pages around it have
 * loaded.
 */
export function channelOrder(pages: Page<PostCard>[] | undefined): PostCard[] {
  return (pages ?? [])
    .flatMap((page) => page.items)
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

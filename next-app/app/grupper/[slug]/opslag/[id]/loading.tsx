import { PostPageLoading } from "@/components/PostPageLoading";

/**
 * Opening a post from its own group's feed: the `[slug]` layout stays, and
 * this covers the wait for the post itself (`page.tsx` reads it on the
 * server). The same placeholder the page draws while it fetches, so the back
 * link, the card and the right column are already where they will be.
 */
export default function PostLoading() {
  return <PostPageLoading />;
}

import { NewsRoute } from "@/experiments/news/FeedTabs";

/**
 * The Nyheder tab (OSO-1119), drawn by the feed's layout. Without the active
 * news experiment, `NewsRoute` sends the reader to `/feed`.
 */
export default function FeedNewsPage() {
  return <NewsRoute />;
}

"use client";

import { useInfiniteQuery } from "@tanstack/react-query";
import { getBroadcasts, type Broadcast } from "@/lib/api/broadcasts";
import { formatShortDateTime } from "@/lib/dates";
import { cn } from "@/components/ui/cn";
import { useLocale, useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/groupsAdmin2";
import { Loader } from "@/components/ui/Loading";

/** The one key the page invalidates after a send, so the list and the form agree. */
export function broadcastHistoryKey(ref: string) {
  return ["v1", "broadcasts", ref] as const;
}

const STATUS_LABEL = {
  pending: "statusQueued",
  processing: "statusSending",
  completed: "statusSent",
  failed: "statusFailed",
} as const satisfies Record<Broadcast["status"], keyof (typeof m)["da"]>;

/**
 * Sent mass-posts, cursor-paged (OSO-435). This is the only place a broadcast
 * is listed once the page that sent it has been reloaded: the in-flight
 * progress card above lives in component state, so without this list a
 * reload mid-send lost the broadcast from view entirely.
 *
 * The document carries counts, not the targets themselves and not the posts
 * the fan-out created — so a row says "x af y undergrupper" and links nowhere.
 * Showing less beats widening the wire for an admin list.
 *
 * `onFollow` re-attaches the progress card to a broadcast that is still
 * running, which is what a reload mid-send needs.
 */
export function BroadcastHistory({
  slug,
  onFollow,
}: {
  slug: string;
  onFollow?: (broadcastId: number) => void;
}) {
  const t = useT(m);
  const query = useInfiniteQuery({
    queryKey: broadcastHistoryKey(slug),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam }) => getBroadcasts(slug, { cursor: pageParam }),
    getNextPageParam: (last) => (last.hasMore ? last.nextCursor : undefined),
  });

  const rows = query.data?.pages.flatMap((p) => p.items) ?? [];

  return (
    <section aria-labelledby="broadcast-history-heading" className="border-t border-border">
      <div className="p-4 border-b border-border">
        <h2 id="broadcast-history-heading" className="font-semibold text-foreground">
          {t.sentBroadcasts}
        </h2>
      </div>

      {query.isLoading ? (
        <Loader />
      ) : query.isError ? (
        <p className="p-4 text-sm text-destructive">{t.historyLoadFailed}</p>
      ) : rows.length === 0 ? (
        <p className="p-4 text-sm text-muted-foreground">{t.noBroadcastsYet}</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((b) => (
            <BroadcastRow key={b.id} broadcast={b} onFollow={onFollow} />
          ))}
        </ul>
      )}

      {query.hasNextPage && (
        <button
          type="button"
          onClick={() => query.fetchNextPage()}
          disabled={query.isFetchingNextPage}
          className="w-full py-3 text-sm text-primary hover:underline disabled:opacity-50"
        >
          {query.isFetchingNextPage ? t.loading : t.showMore}
        </button>
      )}
    </section>
  );
}

function BroadcastRow({
  broadcast,
  onFollow,
}: {
  broadcast: Broadcast;
  onFollow?: (broadcastId: number) => void;
}) {
  const locale = useLocale();
  const t = useT(m);
  const running = broadcast.status === "pending" || broadcast.status === "processing";
  const failed = broadcast.status === "failed";
  return (
    <li className="p-4 space-y-1">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-sm font-medium text-foreground truncate">
          {broadcast.title || firstLine(broadcast.bodyMarkdown)}
        </p>
        <span
          className={cn(
            "shrink-0 text-xs px-2 py-0.5 rounded-full bg-muted text-muted-foreground",
            failed && "bg-destructive-muted text-destructive-muted-foreground",
          )}
        >
          {t[STATUS_LABEL[broadcast.status]]}
        </span>
      </div>
      {broadcast.title && (
        <p className="text-sm text-muted-foreground truncate">{firstLine(broadcast.bodyMarkdown)}</p>
      )}
      <p className="text-xs text-subtle-foreground">
        {[
          formatShortDateTime(broadcast.createdAt, locale),
          broadcast.sentBy?.name ?? t.unknownSender,
          t.subGroupsProgress(broadcast.createdCount, broadcast.targetCount),
        ].join(" · ")}
        {running && onFollow && (
          <>
            {" · "}
            <button
              type="button"
              onClick={() => onFollow(broadcast.id)}
              className="text-primary hover:underline"
            >
              {t.follow}
            </button>
          </>
        )}
      </p>
    </li>
  );
}

/** The first non-empty line of the body, as the row's one-line summary. */
export function firstLine(markdown: string): string {
  return markdown.split("\n").map((l) => l.trim()).find(Boolean) ?? "";
}

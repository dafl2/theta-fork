"use client";

import { useEffect, useRef, useState } from "react";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cYouTube";
import { useYouTubeVideo } from "@/lib/hooks/useYouTubeVideo";
import { youtubeRows } from "@/lib/youtubeRows";
import { YouTubeEmbed, youtubePosterUrl } from "./YouTubeEmbed";
import { cn } from "./ui/cn";

/**
 * A post's or a comment's YouTube links (OSO-1520): one link is one player,
 * as before; several are ONE player for the first and a compact row for each
 * of the others, and a tap on a row plays that video in the player. Which rows
 * show, which is marked and what folds is `lib/youtubeRows.ts`, shared with
 * the app. DMs keep a player per link (`RichContent` does not come here).
 */
export function YouTubeList({ videoIds, className }: { videoIds: string[]; className?: string }) {
  const t = useT(m);
  const [picked, setPicked] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const { player, chosen, rows, total, more } = youtubeRows(videoIds, picked, expanded);

  // "Vis N mere" goes away when pressed; focus goes to the first row it revealed.
  const listRef = useRef<HTMLUListElement>(null);
  const revealedFrom = useRef<number | null>(null);
  useEffect(() => {
    if (!expanded || revealedFrom.current === null) return;
    listRef.current?.querySelectorAll("button")[revealedFrom.current]?.focus();
    revealedFrom.current = null;
  }, [expanded]);

  return (
    <div className={className}>
      {/* Keyed by the video, so a pick starts a fresh player rather than
          pointing a playing iframe somewhere else. */}
      <YouTubeEmbed key={player} videoId={player} autoplay={chosen} />
      {rows.length > 0 && (
        <ul ref={listRef} className="-mt-1 flex flex-col gap-1">
          {rows.map((row) => (
            <li key={row.id}>
              <YouTubeRow
                videoId={row.id}
                playing={row.playing}
                position={row.position}
                total={total}
                onPlay={() => setPicked(row.id)}
              />
            </li>
          ))}
        </ul>
      )}
      {more > 0 && (
        <button
          type="button"
          onClick={() => {
            revealedFrom.current = rows.length;
            setExpanded(true);
          }}
          className="mt-1 text-sm font-medium text-primary hover:underline"
        >
          {t.more(more)}
        </button>
      )}
    </div>
  );
}

function YouTubeRow({
  videoId,
  playing,
  position,
  total,
  onPlay,
}: {
  videoId: string;
  playing: boolean;
  position: number;
  total: number;
  onPlay: () => void;
}) {
  const t = useT(m);
  // The facade's own lookup (OSO-899): through us, nothing of Google's before play.
  const { data: video } = useYouTubeVideo(videoId);
  return (
    <button
      type="button"
      onClick={onPlay}
      aria-label={t.row(video?.title ?? null, position, total)}
      aria-current={playing ? "true" : undefined}
      className={cn(
        "flex w-full items-center gap-3 rounded-lg p-1.5 text-left hover:bg-muted",
        "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring",
        playing && "bg-muted",
      )}
    >
      <span className="relative aspect-video w-24 shrink-0 overflow-hidden rounded-md bg-black">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={youtubePosterUrl(videoId)}
          alt=""
          loading="lazy"
          decoding="async"
          className="size-full object-cover"
          onError={(e) => {
            (e.target as HTMLImageElement).style.display = "none";
          }}
        />
        {/* The one in the player: a play mark over its poster, not colour alone. */}
        {playing && (
          <span className="absolute inset-0 flex items-center justify-center bg-black/55 text-white" aria-hidden="true">
            <svg viewBox="0 0 24 24" fill="currentColor" width="20" height="20">
              <path d="M8 5.14v13.72L19 12z" />
            </svg>
          </span>
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm font-semibold text-foreground">{video ? video.title : t.brand}</span>
        {video?.channel && <span className="block truncate text-xs text-muted-foreground">{video.channel}</span>}
      </span>
    </button>
  );
}

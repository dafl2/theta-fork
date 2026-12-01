"use client";

import type { Attachment } from "@theta/api-client";
import type { Ready } from "@/lib/attachments";
import { fitBox } from "@/lib/mediaFit";
import { cn } from "@/components/ui/cn";
import { stackLabel } from "@/lib/altText";
import { GifFrame, GifPauseButton, isGif, useGifPause } from "@/components/ui/Gif";

/** The largest box a message's picture takes, in px (OSO-1447). */
export const MESSAGE_MEDIA_MAX = 320;

/** How the cards behind the first lie: a fan wide enough to see a little of each, two at most. */
const FAN = ["rotate-[7deg] translate-x-3.5 translate-y-0.5", "-rotate-[6deg] -translate-x-3.5 translate-y-0.5"];

/**
 * A MESSAGE'S PICTURES, OVER ITS BUBBLE (OSO-1447). They used to hang under the
 * bubble, joined to it, in the bubble's width: a portrait photo in a wide
 * bubble left grey on both sides, and a grid cropped it. Now they stand on
 * their own above the words, the first one whole, at its own shape inside
 * `MESSAGE_MEDIA_MAX` square. One picture is just that; more lie under it as a
 * small fan of cards with their number on it. Pressing opens the lightbox at
 * the first, where the rest are a swipe away.
 *
 * Ready images and ready videos alike (a video as its poster, under a play
 * badge); a video that is the message's only picture keeps its player, drawn
 * by the bubble, and so does one still encoding.
 */
export function MessageMedia({
  items,
  label,
  onOpen,
}: {
  items: Ready<Attachment>[];
  /** What pressing does, said: "Vis 3 billeder". */
  label: string;
  onOpen: () => void;
}) {
  const front = items[0];
  // The front picture's own words after "Vis 3 billeder" (OSO-1339).
  const name = stackLabel(label, items);
  const box = fitBox(front.width, front.height, MESSAGE_MEDIA_MAX, MESSAGE_MEDIA_MAX, front.kind === "video" ? 16 / 9 : 1);
  const behind = items.slice(1, 1 + FAN.length);
  const gif = isGif(front);
  const { paused, toggle } = useGifPause();
  // The fan leans past the front card's edges: room for it, so it is not cut by the thread's edge.
  const frame = cn("relative block max-w-full shrink-0", behind.length > 0 && "mx-7 my-3 max-w-[calc(100%-3.5rem)]");
  const size = { width: box.width, aspectRatio: `${box.width} / ${box.height}` };
  const stack = (
    <button
      type="button"
      onClick={onOpen}
      aria-label={name}
      className={gif ? "absolute inset-0 block cursor-pointer" : cn(frame, "cursor-pointer")}
      style={gif ? undefined : size}
    >
      {behind
        .map((a, i) => (
          <span
            key={a.id}
            aria-hidden
            className={cn("absolute inset-0 overflow-hidden rounded-2xl bg-muted shadow-sm", FAN[i])}
          >
            {/* A GIF behind the front card stands still: only its edge shows until the stack is opened (WCAG 2.2.2). */}
            {isGif(a) ? (
              <GifFrame src={a.renditions?.display ?? a.url} paused loading="lazy" decoding="async" className="h-full w-full object-cover" />
            ) : (
              <Still a={a} className="h-full w-full object-cover" />
            )}
          </span>
        ))
        .reverse()}
      {/* `object-contain`: the box is the picture's own shape, so nothing is cut,
          and a picture of unknown size is shown whole in a square. */}
      <span className="absolute inset-0 overflow-hidden rounded-2xl border border-border bg-muted">
        {gif ? (
          <GifFrame src={front.renditions?.display ?? front.url} paused={paused} loading="lazy" decoding="async" className="h-full w-full object-contain" />
        ) : (
          <Still a={front} className="h-full w-full object-contain" />
        )}
        {front.kind === "video" && (
          <span className="absolute inset-0 flex items-center justify-center">
            <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/55 text-white">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M8 5v14l11-7z" />
              </svg>
            </span>
          </span>
        )}
      </span>
      {behind.length > 0 && (
        <span
          aria-hidden
          className="absolute bottom-2 right-2 flex items-center gap-1 rounded-full bg-black/60 px-2 py-0.5 text-xs font-semibold text-white"
        >
          <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <rect x="7" y="7" width="14" height="14" rx="2" />
            <path d="M3 17V5a2 2 0 0 1 2-2h12" />
          </svg>
          {items.length}
        </span>
      )}
    </button>
  );
  // A GIF in front gets its own pause button, beside the stack's button, not in it (WCAG 2.2.2).
  if (!gif) return stack;
  return (
    <div className={frame} style={size}>
      {stack}
      <GifPauseButton paused={paused} onToggle={toggle} />
    </div>
  );
}

/** An image's display rendition, or a video's poster (a dark card without one). */
function Still({ a, className }: { a: Ready<Attachment>; className: string }) {
  const src = a.kind === "video" ? a.posterUrl : (a.renditions?.display ?? a.url);
  if (!src) return <span className="block h-full w-full bg-black" />;
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt="" loading="lazy" decoding="async" className={className} />;
}

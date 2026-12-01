"use client";

import { useRef, useState, type ImgHTMLAttributes, type ReactNode } from "react";
import { cn } from "./cn";
import { usePrefersReducedMotion } from "@/lib/hooks/useIsDesktop";
import { useT } from "@/lib/i18n/client";
import m from "@/lib/i18n/messages/cImage";
import { isGif } from "@/lib/gif";

/**
 * A GIF THAT CAN BE STOPPED (OSO-1339, WCAG 2.2.2): anything that moves for
 * more than five seconds needs a way to pause it. A GIF plays as before, with
 * its own pause button; for someone whose system asks for less motion it
 * starts paused. Each GIF is paused on its own.
 */
export function useGifPause() {
  const reduce = usePrefersReducedMotion();
  const [own, setOwn] = useState<boolean | null>(null);
  const paused = own ?? reduce;
  return { paused, toggle: () => setOwn(!paused) };
}

export { isGif };

/** A grid's cell for a picture: a GIF is marked, so the grid gives it its button. */
export function gridItem(a: { contentType?: string | null }, src: string): string | { gif: string } {
  return isGif(a) ? { gif: src } : src;
}

/** The frame a GIF shows now, drawn onto a canvas of its own size. */
function frameOf(from: HTMLImageElement): HTMLCanvasElement {
  const canvas = document.createElement("canvas");
  canvas.width = from.naturalWidth;
  canvas.height = from.naturalHeight;
  canvas.getContext("2d")?.drawImage(from, 0, 0);
  return canvas;
}

/**
 * THE GIF, OR THE FRAME IT WAS PAUSED ON (OSO-1339). An `<img>` cannot be
 * paused, so at each pause the frame it shows is kept on a canvas, and paused
 * shows THAT in the GIF's place, with its classes and its own size, so
 * nothing moves and the GIF is no longer decoded behind it; play shows the
 * GIF again, from the start. Only a paused GIF costs anything: one that just
 * plays shows as it loads, as before. One that starts paused (less motion
 * asked for) shows nothing until it has loaded and can stand still. Browsers
 * differ in which frame they draw: the current one, or (Firefox) the first.
 * Drawing a picture from another origin is allowed; only reading its pixels
 * is not, and nothing here reads them.
 */
export function GifFrame({
  src,
  paused,
  className,
  ...img
}: { src: string; paused: boolean } & Omit<ImgHTMLAttributes<HTMLImageElement>, "src">) {
  // Which GIF a frame is kept of (a new `src` waits for its own); the frame
  // itself, a canvas, lives outside state, where it can be put on the page.
  const [frame, setFrame] = useState<string | null>(null);
  const kept = useRef<HTMLCanvasElement | null>(null);
  const ready = frame === src;
  // Asked at every render (a new ref each time) and at load: each pause keeps
  // the frame showing then; playing lets the last one go.
  const keep = (el: HTMLImageElement | null) => {
    if (paused && !ready && el?.complete && el.naturalWidth > 0) {
      kept.current = frameOf(el);
      setFrame(src);
    } else if (!paused && frame) {
      kept.current = null;
      setFrame(null);
    }
  };
  if (paused && ready) {
    // The kept canvas itself, in a box that takes no layout of its own: one
    // canvas a paused GIF, not a second one drawn from it at every render.
    // The description (OSO-1339) goes on the canvas itself, the element that
    // is drawn: a `display: contents` box is dropped from some engines'
    // accessibility trees. Without one, the canvas is hidden, as the img was.
    const alt = img.alt || null;
    return (
      <span
        className="contents"
        ref={(box) => {
          const canvas = kept.current;
          if (!box || !canvas) return;
          canvas.className = className ?? "";
          if (alt) {
            canvas.setAttribute("role", "img");
            canvas.setAttribute("aria-label", alt);
            canvas.removeAttribute("aria-hidden");
          } else {
            canvas.removeAttribute("role");
            canvas.removeAttribute("aria-label");
            canvas.setAttribute("aria-hidden", "true");
          }
          if (box.firstChild !== canvas) box.replaceChildren(canvas);
        }}
      />
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      ref={keep}
      alt=""
      {...img}
      src={src}
      onLoad={(e) => {
        keep(e.currentTarget);
        img.onLoad?.(e);
      }}
      className={cn(className, paused && "invisible")}
    />
  );
}

/**
 * The GIF's button, bottom left, a SIBLING of whatever opens the picture (a
 * button in a button is no button): 44 px to press, a 32 px round mark. The
 * play triangle is drawn wider than the pause bars, as Material's icons are,
 * so the two read as the same size.
 */
export function GifPauseButton({ paused, onToggle, className }: { paused: boolean; onToggle: () => void; className?: string }) {
  const t = useT(m);
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onToggle();
      }}
      aria-label={paused ? t.playGif : t.pauseGif}
      className={cn(
        "group absolute left-1.5 bottom-1.5 z-10 flex h-11 w-11 items-center justify-center rounded-full focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-white",
        className,
      )}
    >
      <span className="flex h-8 w-8 items-center justify-center rounded-full border border-white/40 bg-gray-900/70 text-white group-hover:bg-gray-900/85 forced-colors:border-[color:CanvasText] forced-colors:bg-[Canvas] forced-colors:text-[CanvasText]">
        <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
          {paused ? <path d="M8 5v14l11-7z" /> : <path d="M6 19h4V5H6v14zm8-14v14h4V5h-4z" />}
        </svg>
      </span>
    </button>
  );
}

/**
 * A GIF's cell (OSO-1339): the button that opens it, and beside it — not in
 * it — the GIF's own pause button, both inside the cell's box.
 */
export function GifCell({
  src,
  className,
  imgClassName,
  label,
  alt,
  onOpen,
  overlay,
}: {
  src: string;
  className: string;
  imgClassName: string;
  label: string;
  /** The uploader's description (OSO-1339), read when nothing opens it; `label` carries it otherwise. */
  alt?: string | null;
  onOpen?: () => void;
  overlay?: ReactNode;
}) {
  const { paused, toggle } = useGifPause();
  return (
    <div className={className}>
      <GifFrame
        src={src}
        paused={paused}
        loading="lazy"
        decoding="async"
        className={imgClassName}
        alt={onOpen ? "" : (alt ?? "")}
      />
      {overlay}
      {/* The open button lies over the picture, empty and named, so the pause button can sit beside it. */}
      {onOpen && (
        <button
          type="button"
          onClick={onOpen}
          aria-label={label}
          className="absolute inset-0 cursor-pointer focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        />
      )}
      <GifPauseButton paused={paused} onToggle={toggle} />
    </div>
  );
}
